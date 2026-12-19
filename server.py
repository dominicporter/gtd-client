#!/usr/bin/env python3
"""Serve the GTD board and a metadata-only scan of the Joplin sync folder.

The /api/board payload is titles, notebook ids, and tags. Note bodies
and ciphertext are never put in that response or the log. /api/note
reads or writes one note's prose, leaving the title line and footer.
"""

import json
import os
import re
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / "config.json"
# Used only until config.json names a real folder. It is not a notes directory.
UNSET_FOLDER = Path("/notes-folder-not-set")
HOST = os.environ.get("GTD_HOST", "127.0.0.1")
PORT = int(os.environ.get("GTD_PORT", "8765"))

KEEP_TYPES = {"1", "2", "5", "6"}
TAIL_KEYS = ("id", "parent_id", "note_id", "tag_id", "deleted_time", "encryption_applied", "type_")
KEY_RE = re.compile(r"^[A-Za-z0-9_]+$")
PROP_LINE_RE = re.compile(r"^[A-Za-z0-9_]+:")
NOTE_ID_RE = re.compile(r"^[a-f0-9]{32}$")
RESOURCE_REF_RE = re.compile(rb":/([a-f0-9]{32})")
RESOURCE_REF_TEXT_RE = re.compile(r":/([a-f0-9]{32})")
MIME_RE = re.compile(r"^[a-z0-9][a-z0-9.+-]{0,80}/[a-z0-9][a-z0-9.+-]{0,80}$")
IMAGE_MIMES = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif"}
WRITE_LOCK = threading.Lock()

# Column ids match the page. Inbox clears the horizon tag.
HORIZON_TAGS = {
    "daily": "!Daily",
    "weekly": "!Weekly",
    "inbox": "",
    "now": "1-now",
    "next": "2-next",
    "soon": "3-Soon",
    "later": "4-Later",
    "someday": "5-Someday",
    "waiting": "6-Waiting",
}
HORIZON_NAMES = set(tag for tag in HORIZON_TAGS.values() if tag)


def read_config():
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def saved_folder():
    text = str(read_config().get("folder") or "").strip()
    if not text:
        return None
    folder = Path(text).expanduser()
    if not folder.is_absolute():
        return None
    return folder


JOPLIN = saved_folder() or UNSET_FOLDER


def folder_settings():
    return {"folder": str(JOPLIN)}


def set_folder(raw):
    global JOPLIN
    text = str(raw or "").strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        text = text[1:-1].strip()
    if not text:
        raise ValueError("folder")
    folder = Path(text).expanduser()
    if not folder.is_absolute():
        raise ValueError("folder")
    try:
        folder = folder.resolve(strict=True)
    except OSError:
        raise ValueError("folder")
    if not folder.is_dir():
        raise ValueError("folder")
    data = read_config()
    data["folder"] = str(folder)
    CONFIG_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    JOPLIN = folder
    CATALOG.ready = False
    return folder_settings()


def read_edges(path):
    size = path.stat().st_size
    with path.open("rb") as handle:
        if size <= 8192:
            blob = handle.read()
            return blob[:2048], blob
        head = handle.read(2048)
        handle.seek(size - 8192)
        return head, handle.read()


def parse_props(tail):
    text = tail.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")
    lines = text.split("\n")
    end = len(lines) - 1
    while end >= 0 and lines[end].strip() == "":
        end -= 1
    if end < 0:
        return None
    props = {}
    saw_type = False
    for index in range(end, -1, -1):
        line = lines[index].strip()
        if line == "":
            break
        cut = line.find(":")
        if cut <= 0:
            return props if saw_type else None
        key = line[:cut].strip()
        if not KEY_RE.match(key):
            return props if saw_type else None
        props[key] = line[cut + 1 :].strip()
        if key == "type_":
            saw_type = True
    return props if saw_type else None


def title_from_head(head, encrypted):
    if encrypted:
        return ""
    lines = head.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    title = (lines[0] if lines else "").strip()
    if not title:
        return ""
    title_block = len(lines) > 1 and lines[1].strip() == ""
    if not title_block and PROP_LINE_RE.match(title):
        return ""
    return title[:300]


def safe_value(value):
    value = value.replace("\r", " ").replace("\n", " ").strip()
    if not value or len(value) > 80:
        return ""
    return value


def entry_for(path):
    head, tail = read_edges(path)
    props = parse_props(tail)
    if not props:
        return None
    kind = props.get("type_", "")
    if kind not in KEEP_TYPES:
        return None
    encrypted = props.get("encryption_applied") == "1" or bool(props.get("encryption_cipher_text", "").strip())
    title = title_from_head(head, encrypted)
    kept = []
    for key in TAIL_KEYS:
        if key not in props:
            continue
        value = safe_value(props[key])
        if key == "type_":
            value = kind
        elif key == "encryption_applied":
            value = "1" if encrypted else (value or "0")
        if value == "" and key != "parent_id":
            continue
        kept.append(key + ": " + value)
    if encrypted and not any(line.startswith("encryption_applied:") for line in kept):
        kept.append("encryption_applied: 1")
    if "type_: " + kind not in kept:
        kept.append("type_: " + kind)
    result = {
        "path": path.name,
        "head": (title + "\n\n") if title else "",
        "tail": "\n".join(kept) + "\n",
    }
    if kind == "1" and not encrypted and has_file_attachment(path, head, tail):
        result["attachment"] = True
    return result


def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def bare_note_id(value):
    text = str(value or "")
    if text.startswith("joplin:"):
        text = text[7:]
    if not NOTE_ID_RE.fullmatch(text):
        return ""
    return text


def notebook_key(title):
    name = re.sub(r"\s+", " ", re.sub(r"[_-]+", " ", str(title or "").strip().lower()))
    if name in {"action pending", "actions pending", "pending actions", "pending"}:
        return "pending"
    if "action" in name and "pending" in name:
        return "pending"
    if name in {"completed", "complete", "done"}:
        return "completed"
    if name in {"cabinet", "cabinets"}:
        return "cabinet"
    return ""


def read_text(path):
    return path.read_bytes().decode("utf-8")


def footer_bounds(lines):
    end = len(lines) - 1
    while end >= 0 and lines[end] == "":
        end -= 1
    if end < 0:
        return None
    start = None
    saw_type = False
    index = end
    while index >= 0:
        stripped = lines[index].strip()
        if stripped == "":
            break
        cut = stripped.find(":")
        if cut <= 0 or not KEY_RE.fullmatch(stripped[:cut].strip()):
            if saw_type:
                break
            return None
        if stripped[:cut].strip() == "type_":
            saw_type = True
        start = index
        index -= 1
    if not saw_type or start is None:
        return None
    return start, end


def footer_props(lines, start, end):
    props = {}
    for index in range(start, end + 1):
        stripped = lines[index].strip()
        cut = stripped.find(":")
        if cut <= 0:
            continue
        props[stripped[:cut].strip()] = stripped[cut + 1 :].strip()
    return props


def write_footer(path, changes):
    """Replace footer fields only. The bytes before the footer stay as they were."""
    raw = path.read_bytes()
    newline = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8")
    lines = text.split(newline)
    bounds = footer_bounds(lines)
    if not bounds:
        raise ValueError("no footer")
    start, end = bounds
    body = newline.join(lines[:start])
    props = footer_props(lines, start, end)
    if props.get("type_") not in {"1", "5", "6"}:
        raise ValueError("unsupported item")
    if props.get("encryption_applied") == "1" or props.get("encryption_cipher_text", "").strip():
        raise ValueError("encrypted")
    for key, value in changes.items():
        props[key] = value
    order = [lines[index].strip().split(":", 1)[0].strip() for index in range(start, end + 1)]
    for key in changes:
        if key not in order:
            order.insert(-1 if order and order[-1] == "type_" else len(order), key)
    rebuilt = [key + ": " + props.get(key, "") for key in order]
    trailing = newline.join(lines[end + 1 :])
    parts = []
    if body:
        parts.append(body)
    parts.append(newline.join(rebuilt))
    if trailing:
        parts.append(trailing)
    written = newline.join(parts)
    if not written.startswith(body):
        raise ValueError("body changed")
    path.write_bytes(written.encode("utf-8"))
    return props


MAX_NOTE_BODY = 400000


def split_title(lines, footer_start):
    if footer_start <= 0 or not lines or not lines[0].strip():
        return "", 0
    first = lines[0].strip()
    title_block = len(lines) > 1 and lines[1].strip() == ""
    if not title_block and PROP_LINE_RE.match(first):
        return "", 0
    body_start = 2 if title_block else 1
    if body_start > footer_start:
        body_start = footer_start
    return first[:300], body_start


def note_document(text, note_id):
    newline = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(newline)
    bounds = footer_bounds(lines)
    if not bounds:
        raise ValueError("no footer")
    start, end = bounds
    props = footer_props(lines, start, end)
    if props.get("type_") != "1":
        raise ValueError("not a note")
    if props.get("id") != note_id:
        raise ValueError("id")
    encrypted = props.get("encryption_applied") == "1" or bool(props.get("encryption_cipher_text", "").strip())
    title, body_start = split_title(lines, start)
    body_lines = lines[body_start:start]
    while body_lines and body_lines[-1] == "":
        body_lines.pop()
    return {
        "newline": newline,
        "lines": lines,
        "start": start,
        "end": end,
        "props": props,
        "title": "" if encrypted else title,
        "title_line": lines[0] if title else "",
        "body": "" if encrypted else newline.join(body_lines),
        "encrypted": encrypted,
        "deleted": props.get("deleted_time", "0") not in ("", "0"),
    }


def replace_body(text, note_id, body, now):
    if not isinstance(body, str):
        raise ValueError("body")
    body = body.replace("\r\n", "\n").replace("\r", "\n").rstrip("\n")
    if len(body) > MAX_NOTE_BODY:
        raise ValueError("too large")
    doc = note_document(text, note_id)
    if doc["encrypted"]:
        raise ValueError("encrypted")
    if doc["deleted"]:
        raise ValueError("deleted")
    footer = []
    for index in range(doc["start"], doc["end"] + 1):
        line = doc["lines"][index]
        stripped = line.strip()
        cut = stripped.find(":")
        key = stripped[:cut].strip() if cut > 0 else ""
        if key in ("updated_time", "user_updated_time"):
            footer.append(key + ": " + now)
        else:
            footer.append(line)
    out = []
    if doc["title_line"]:
        out.append(doc["title_line"])
        out.append("")
    if body:
        out.extend(body.split("\n"))
        out.append("")
    out.extend(footer)
    written = doc["newline"].join(out)
    if not written.endswith(doc["newline"]):
        written += doc["newline"]
    if doc["title_line"] and not written.startswith(doc["title_line"] + doc["newline"]):
        raise ValueError("title changed")
    return written


def clean_download_name(name, ext):
    text = re.sub(r"[\r\n\"\\/]+", " ", str(name or ""))
    text = re.sub(r"\s+", " ", text).strip(" .")
    ascii_name = text.encode("ascii", "ignore").decode("ascii").strip(" .")
    ascii_name = re.sub(r"[^A-Za-z0-9._ -]", "", ascii_name).strip(" .")
    if not ascii_name:
        ascii_name = "file"
    if ext and "." not in ascii_name:
        ascii_name += "." + ext
    return ascii_name[:180]


def blob_path(resource_id):
    folder = (JOPLIN / ".resource").resolve()
    path = (folder / resource_id).resolve()
    if path.parent != folder:
        return None
    return path


def has_file_attachment(path, head, tail):
    """True when the note points at a Joplin file that is actually on disk."""

    def hit(blob):
        if not blob:
            return False
        for match in RESOURCE_REF_RE.findall(blob):
            candidate = blob_path(match.decode("ascii"))
            if candidate is not None and candidate.is_file():
                return True
        return False

    if hit(head) or hit(tail):
        return True
    try:
        size = path.stat().st_size
    except OSError:
        return False
    if size <= 10240:
        return False
    start = 2000
    end = size - 8192 + 48
    if end <= start:
        return False
    try:
        handle = path.open("rb")
    except OSError:
        return False
    with handle:
        handle.seek(start)
        leftover = b""
        remaining = end - start
        while remaining > 0:
            chunk = handle.read(min(65536, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            window = leftover + chunk
            if hit(window):
                return True
            leftover = window[-48:]
    return False


def resource_record(resource_id):
    meta_path = JOPLIN / (resource_id + ".md")
    if not meta_path.is_file():
        return None
    try:
        lines = read_text(meta_path).split("\n")
    except (OSError, UnicodeError):
        return None
    bounds = footer_bounds(lines)
    if not bounds:
        return None
    props = footer_props(lines, bounds[0], bounds[1])
    if props.get("type_") != "4" or props.get("id") != resource_id:
        return None
    encrypted = (
        props.get("encryption_applied") == "1"
        or bool(props.get("encryption_cipher_text", "").strip())
        or props.get("encryption_blob_encrypted") == "1"
    )
    mime = props.get("mime", "").strip().lower()
    if not MIME_RE.fullmatch(mime):
        mime = "application/octet-stream"
    ext = re.sub(r"[^a-z0-9]", "", props.get("file_extension", "").lower())[:8]
    name = clean_download_name(lines[0].strip() if lines else "", ext)
    blob = blob_path(resource_id)
    size = None
    if blob and blob.is_file() and not encrypted:
        try:
            size = blob.stat().st_size
        except OSError:
            size = None
    available = size is not None
    return {
        "name": name,
        "mime": mime,
        "image": available and mime in IMAGE_MIMES,
        "available": available,
        "encrypted": encrypted,
        "size": size,
        "path": blob if available else None,
    }


def resources_for_body(body):
    found = {}
    for resource_id in RESOURCE_REF_TEXT_RE.findall(body or ""):
        if resource_id in found:
            continue
        if len(found) >= 80:
            break
        record = resource_record(resource_id)
        if not record:
            continue
        found[resource_id] = {
            "name": record["name"],
            "mime": record["mime"],
            "image": record["image"],
            "available": record["available"],
            "encrypted": record["encrypted"],
            "size": record["size"],
        }
    return found


def load_note(note_id):
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    doc = note_document(read_text(path), note_id)
    payload = {
        "id": "joplin:" + note_id,
        "title": doc["title"],
        "encrypted": doc["encrypted"],
    }
    if not doc["encrypted"]:
        payload["body"] = doc["body"]
        payload["resources"] = resources_for_body(doc["body"])
    return payload


def save_note(raw_id, body):
    note_id = bare_note_id(raw_id)
    if not note_id:
        raise ValueError("id")
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    raw = path.read_bytes()
    text = raw.decode("utf-8")
    written = replace_body(text, note_id, body, iso_now())
    path.write_bytes(written.encode("utf-8"))
    return load_note(note_id)


class Catalog:
    def __init__(self):
        self.ready = False
        self.folders = {}
        self.tags = {}
        self.labels = {}
        self.tag_by_id = {}
        self.links = {}
        self.folder_parents = {}
        self.folder_titles = {}

    def load(self):
        folders = {}
        tags = {}
        labels = {}
        tag_by_id = {}
        links = {}
        folder_parents = {}
        folder_titles = {}
        for path in JOPLIN.iterdir():
            if not path.is_file() or path.suffix.lower() != ".md" or path.name.startswith("."):
                continue
            try:
                lines = read_text(path).split("\n")
            except (OSError, UnicodeError):
                continue
            bounds = footer_bounds(lines)
            if not bounds:
                continue
            props = footer_props(lines, bounds[0], bounds[1])
            kind = props.get("type_")
            item_id = props.get("id", "")
            if not NOTE_ID_RE.fullmatch(item_id):
                continue
            deleted = props.get("deleted_time", "0") not in ("", "0")
            if kind == "2" and not deleted:
                title = lines[0].strip() if len(lines) > 1 and lines[1].strip() == "" else ""
                parent = props.get("parent_id", "").strip()
                folder_parents[item_id] = parent
                folder_titles[item_id] = title
                if not parent:
                    key = notebook_key(title)
                    if key and key not in folders:
                        folders[key] = item_id
            elif kind == "5" and not deleted:
                title = lines[0].strip() if len(lines) > 1 and lines[1].strip() == "" else ""
                if title:
                    tag_by_id[item_id] = title
                    labels.setdefault(title.casefold(), {"id": item_id, "title": title})
                if title in HORIZON_NAMES and title not in tags:
                    tags[title] = item_id
            elif kind == "6":
                note_id = props.get("note_id", "")
                tag_id = props.get("tag_id", "")
                if NOTE_ID_RE.fullmatch(note_id) and NOTE_ID_RE.fullmatch(tag_id):
                    links.setdefault(note_id, []).append({
                        "id": item_id,
                        "tag_id": tag_id,
                        "deleted": deleted,
                        "path": path,
                    })
        self.folders = folders
        self.tags = tags
        self.labels = labels
        self.tag_by_id = tag_by_id
        self.links = links
        self.folder_parents = folder_parents
        self.folder_titles = folder_titles
        self.ready = True


CATALOG = Catalog()


def ensure_catalog():
    if not CATALOG.ready:
        CATALOG.load()
    missing_folder = any(key not in CATALOG.folders for key in ("pending", "completed", "cabinet"))
    missing_tag = any(name not in CATALOG.tags for name in HORIZON_NAMES)
    if missing_folder or missing_tag:
        CATALOG.load()


def new_file_id():
    for _ in range(5):
        item_id = uuid.uuid4().hex
        if not (JOPLIN / (item_id + ".md")).exists():
            return item_id
    raise RuntimeError("id")


def write_item(item_id, lines):
    path = JOPLIN / (item_id + ".md")
    path.write_bytes(("\n".join(lines)).encode("utf-8"))
    return path


def is_horizon_name(name):
    if name in HORIZON_NAMES:
        return True
    compact = re.sub(r"[\s_-]+", "", name).lower()
    return compact in {"!daily", "!weekly", "1now", "2next", "3soon", "4later", "5someday", "6waiting"}


def clean_tag_name(name):
    text = re.sub(r"\s+", " ", str(name or "").replace("\r", " ").replace("\n", " ")).strip()
    if not text or len(text) > 80:
        raise ValueError("name")
    if is_horizon_name(text):
        raise ValueError("horizon")
    return text


def note_tag_names(note_id):
    names = []
    seen = set()
    for link in CATALOG.links.get(note_id, []):
        if link["deleted"]:
            continue
        title = CATALOG.tag_by_id.get(link["tag_id"], "")
        if not title:
            continue
        key = title.casefold()
        if key in seen:
            continue
        seen.add(key)
        names.append(title)
    return names


def require_note(note_id):
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    doc = note_document(read_text(path), note_id)
    if doc["encrypted"] or doc["deleted"]:
        raise ValueError("note")
    return doc


def create_label(title):
    tag_id = new_file_id()
    now = iso_now()
    write_item(tag_id, [
        title,
        "",
        "id: " + tag_id,
        "created_time: " + now,
        "updated_time: " + now,
        "user_created_time: " + now,
        "user_updated_time: " + now,
        "encryption_cipher_text: ",
        "encryption_applied: 0",
        "is_shared: 0",
        "parent_id: ",
        "type_: 5",
        "",
    ])
    CATALOG.labels[title.casefold()] = {"id": tag_id, "title": title}
    CATALOG.tag_by_id[tag_id] = title
    return tag_id


def create_label_link(note_id, tag_id):
    link_id = new_file_id()
    now = iso_now()
    path = write_item(link_id, [
        "id: " + link_id,
        "note_id: " + note_id,
        "tag_id: " + tag_id,
        "created_time: " + now,
        "updated_time: " + now,
        "user_created_time: " + now,
        "user_updated_time: " + now,
        "encryption_cipher_text: ",
        "encryption_applied: 0",
        "is_shared: 0",
        "type_: 6",
        "",
    ])
    CATALOG.links.setdefault(note_id, []).append({
        "id": link_id,
        "tag_id": tag_id,
        "deleted": False,
        "path": path,
    })


def stamp_deleted(path):
    now = iso_now()
    now_ms = str(int(time.time() * 1000))
    write_footer(path, {
        "deleted_time": now_ms,
        "updated_time": now,
        "user_updated_time": now,
    })


def find_label(name):
    return CATALOG.labels.get(name.casefold())


def add_tag(note_id, raw_name):
    name = clean_tag_name(raw_name)
    require_note(note_id)
    label = find_label(name)
    if label:
        tag_id = label["id"]
        title = label["title"]
    else:
        title = name
        tag_id = create_label(title)
    active = False
    deleted_link = None
    for link in CATALOG.links.get(note_id, []):
        if link["tag_id"] != tag_id:
            continue
        if not link["deleted"]:
            active = True
            break
        deleted_link = link
    if not active and deleted_link:
        now = iso_now()
        write_footer(deleted_link["path"], {
            "deleted_time": "0",
            "updated_time": now,
            "user_updated_time": now,
        })
        deleted_link["deleted"] = False
    elif not active:
        create_label_link(note_id, tag_id)
    return {"id": "joplin:" + note_id, "tags": note_tag_names(note_id)}


def remove_tag(note_id, raw_name):
    name = clean_tag_name(raw_name)
    require_note(note_id)
    label = find_label(name)
    if not label:
        return {"id": "joplin:" + note_id, "tags": note_tag_names(note_id)}
    for link in CATALOG.links.get(note_id, []):
        if link["tag_id"] != label["id"] or link["deleted"]:
            continue
        stamp_deleted(link["path"])
        link["deleted"] = True
    return {"id": "joplin:" + note_id, "tags": note_tag_names(note_id)}


def delete_tag(raw_name):
    name = clean_tag_name(raw_name)
    label = find_label(name)
    if not label:
        raise ValueError("missing")
    tag_id = label["id"]
    path = JOPLIN / (tag_id + ".md")
    if path.is_file():
        stamp_deleted(path)
    for links in CATALOG.links.values():
        for link in links:
            if link["tag_id"] != tag_id or link["deleted"]:
                continue
            stamp_deleted(link["path"])
            link["deleted"] = True
    CATALOG.labels.pop(label["title"].casefold(), None)
    CATALOG.tag_by_id.pop(tag_id, None)
    return {"deleted": label["title"]}


def list_tags():
    ensure_catalog()
    names = [item["title"] for item in CATALOG.labels.values() if not is_horizon_name(item["title"])]
    names.sort(key=str.casefold)
    return names


def change_tag(data):
    ensure_catalog()
    if data.get("delete"):
        return delete_tag(data.get("delete"))
    note_id = bare_note_id(data.get("id"))
    if not note_id:
        raise ValueError("id")
    if "add" in data:
        return add_tag(note_id, data.get("add"))
    if "remove" in data:
        return remove_tag(note_id, data.get("remove"))
    raise ValueError("change")


def create_link(note_id, tag_name):
    tag_id = CATALOG.tags[tag_name]
    link_id = new_file_id()
    now = iso_now()
    path = write_item(link_id, [
        "id: " + link_id,
        "note_id: " + note_id,
        "tag_id: " + tag_id,
        "created_time: " + now,
        "updated_time: " + now,
        "user_created_time: " + now,
        "user_updated_time: " + now,
        "encryption_cipher_text: ",
        "encryption_applied: 0",
        "is_shared: 0",
        "type_: 6",
    ])
    CATALOG.links.setdefault(note_id, []).append({
        "id": link_id,
        "tag_id": tag_id,
        "deleted": False,
        "path": path,
    })


def set_horizon(note_id, column):
    if column not in HORIZON_TAGS:
        raise ValueError("column")
    target_name = HORIZON_TAGS[column]
    target_id = CATALOG.tags[target_name] if target_name else ""
    horizon_ids = set(CATALOG.tags.values())
    now = iso_now()
    now_ms = str(int(time.time() * 1000))
    active_target = False
    for link in CATALOG.links.get(note_id, []):
        if link["tag_id"] not in horizon_ids:
            continue
        keep = bool(target_id) and link["tag_id"] == target_id and not active_target
        if keep and link["deleted"]:
            write_footer(link["path"], {
                "deleted_time": "0",
                "updated_time": now,
                "user_updated_time": now,
            })
            link["deleted"] = False
        elif not keep and not link["deleted"]:
            write_footer(link["path"], {
                "deleted_time": now_ms,
                "updated_time": now,
                "user_updated_time": now,
            })
            link["deleted"] = True
        if keep:
            active_target = True
    if target_id and not active_target:
        create_link(note_id, target_name)
    return target_name


def set_notebook(note_id, list_name):
    if list_name not in {"pending", "completed", "cabinet"}:
        raise ValueError("list")
    parent_id = CATALOG.folders[list_name]
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    lines = read_text(path).split("\n")
    bounds = footer_bounds(lines)
    if not bounds:
        raise ValueError("no footer")
    props = footer_props(lines, bounds[0], bounds[1])
    if props.get("type_") != "1":
        raise ValueError("not a note")
    if props.get("parent_id") == parent_id:
        return parent_id
    now = iso_now()
    write_footer(path, {
        "parent_id": parent_id,
        "updated_time": now,
        "user_updated_time": now,
    })
    return parent_id


def create_note(title, column):
    title = str(title or "").strip().replace("\r", " ").replace("\n", " ")[:300]
    if not title:
        raise ValueError("title")
    if column not in HORIZON_TAGS:
        column = "inbox"
    note_id = new_file_id()
    parent_id = CATALOG.folders["pending"]
    now = iso_now()
    write_item(note_id, [
        title,
        "",
        "id: " + note_id,
        "parent_id: " + parent_id,
        "created_time: " + now,
        "updated_time: " + now,
        "is_conflict: 0",
        "latitude: 0.00000000",
        "longitude: 0.00000000",
        "altitude: 0.0000",
        "author: ",
        "source_url: ",
        "is_todo: 0",
        "todo_due: 0",
        "todo_completed: 0",
        "source: ",
        "source_application: ",
        "application_data: ",
        "order: 0",
        "user_created_time: " + now,
        "user_updated_time: " + now,
        "encryption_cipher_text: ",
        "encryption_applied: 0",
        "markup_language: 1",
        "is_shared: 0",
        "share_id: ",
        "conflict_original_id: ",
        "master_key_id: ",
        "user_data: ",
        "type_: 1",
    ])
    tag = ""
    if HORIZON_TAGS[column]:
        create_link(note_id, HORIZON_TAGS[column])
        tag = HORIZON_TAGS[column]
    return {
        "id": "joplin:" + note_id,
        "title": title,
        "list": "pending",
        "tags": [tag] if tag else [],
    }


def board_kind(parent_id):
    seen = set()
    current = str(parent_id or "").strip()
    while current and current not in seen:
        seen.add(current)
        if current not in CATALOG.folder_titles:
            return ""
        parent = CATALOG.folder_parents.get(current, "")
        if not parent:
            return notebook_key(CATALOG.folder_titles.get(current, ""))
        current = parent
    return ""


def touch_deleted(note_id, deleted):
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    doc = note_document(read_text(path), note_id)
    if doc["encrypted"]:
        raise ValueError("encrypted")
    now = iso_now()
    now_ms = str(int(time.time() * 1000))
    write_footer(path, {
        "deleted_time": now_ms if deleted else "0",
        "updated_time": now,
        "user_updated_time": now,
    })
    kind = board_kind(doc["props"].get("parent_id", "")) or "pending"
    return {"id": "joplin:" + note_id, "list": "bin" if deleted else kind}


def unlink_note_links(note_ids):
    wanted = set(note_ids)
    if not wanted:
        return
    for path in list(JOPLIN.iterdir()):
        if not path.is_file() or path.suffix.lower() != ".md" or path.name.startswith("."):
            continue
        try:
            props = parse_props(read_edges(path)[1])
        except OSError:
            continue
        if not props or props.get("type_") != "6":
            continue
        if props.get("note_id") not in wanted:
            continue
        try:
            path.unlink()
        except OSError:
            pass
    for note_id in wanted:
        CATALOG.links.pop(note_id, None)


def binned_ids():
    ensure_catalog()
    found = []
    for path in JOPLIN.iterdir():
        if not path.is_file() or path.suffix.lower() != ".md" or path.name.startswith("."):
            continue
        note_id = path.stem
        if not NOTE_ID_RE.fullmatch(note_id):
            continue
        try:
            props = parse_props(read_edges(path)[1])
        except OSError:
            continue
        if not props or props.get("type_") != "1" or props.get("id") != note_id:
            continue
        if props.get("deleted_time", "0") in ("", "0"):
            continue
        if props.get("encryption_applied") == "1" or props.get("encryption_cipher_text", "").strip():
            continue
        if not board_kind(props.get("parent_id", "")):
            continue
        found.append(note_id)
    return found


def purge_note(note_id):
    path = JOPLIN / (note_id + ".md")
    if not path.is_file():
        raise ValueError("missing")
    doc = note_document(read_text(path), note_id)
    if not doc["deleted"]:
        raise ValueError("not bin")
    unlink_note_links([note_id])
    path.unlink()
    return {"id": "joplin:" + note_id}


def empty_bin():
    ids = binned_ids()
    unlink_note_links(ids)
    removed = []
    for note_id in ids:
        path = JOPLIN / (note_id + ".md")
        if not path.is_file():
            continue
        path.unlink()
        removed.append("joplin:" + note_id)
    return {"ids": removed}


def restore_all():
    restored = []
    for note_id in binned_ids():
        restored.append(touch_deleted(note_id, False))
    return {"cards": restored}


def change_bin(data):
    ensure_catalog()
    op = str(data.get("op") or "")
    if op == "empty":
        return empty_bin()
    if op == "restore-all":
        return restore_all()
    note_id = bare_note_id(data.get("id"))
    if not note_id:
        raise ValueError("id")
    if op == "trash":
        return touch_deleted(note_id, True)
    if op == "restore":
        return touch_deleted(note_id, False)
    if op == "delete":
        return purge_note(note_id)
    raise ValueError("change")


def apply_move(data):
    note_id = bare_note_id(data.get("id"))
    if not note_id:
        raise ValueError("id")
    result = {"id": "joplin:" + note_id}
    if "column" in data:
        result["tag"] = set_horizon(note_id, str(data.get("column") or ""))
    if "list" in data:
        result["parent"] = set_notebook(note_id, str(data.get("list") or ""))
    if "column" not in data and "list" not in data:
        raise ValueError("change")
    return result


def scan_joplin():
    entries = []
    if not JOPLIN.is_dir():
        return entries
    for path in JOPLIN.iterdir():
        if not path.is_file():
            continue
        name = path.name
        if name.startswith(".") or not name.lower().endswith(".md"):
            continue
        try:
            entry = entry_for(path)
        except OSError:
            continue
        if entry:
            entries.append(entry)
    return entries


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route = self.path.split("?", 1)[0]
        if route == "/api/board":
            self.serve_board()
            return
        if route == "/api/note":
            self.serve_note()
            return
        if route == "/api/resource":
            self.serve_resource()
            return
        if route == "/api/tags":
            self.serve_tags()
            return
        if route == "/api/settings":
            self.send_json(200, folder_settings())
            return
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path not in {"/api/move", "/api/add", "/api/note", "/api/tag", "/api/bin", "/api/settings"}:
            self.send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        limit = 600000 if path == "/api/note" else 65536
        if length < 0 or length > limit:
            self.send_json(413, {"error": "too large"})
            return
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeError, json.JSONDecodeError, ValueError):
            self.send_json(400, {"error": "bad json"})
            return
        if not isinstance(data, dict):
            self.send_json(400, {"error": "bad json"})
            return
        try:
            with WRITE_LOCK:
                if path == "/api/settings":
                    result = set_folder(data.get("folder"))
                elif path == "/api/note":
                    result = save_note(data.get("id"), data.get("body"))
                elif path == "/api/tag":
                    result = change_tag(data)
                elif path == "/api/bin":
                    result = change_bin(data)
                else:
                    ensure_catalog()
                    if path == "/api/add":
                        result = create_note(data.get("title"), str(data.get("column") or "inbox"))
                    else:
                        result = apply_move(data)
        except ValueError as err:
            code = str(err)
            if code in ("horizon", "folder"):
                self.send_json(400, {"error": code})
                return
            self.send_json(400, {"error": "not saved"})
            return
        except Exception:
            self.send_json(400, {"error": "not saved"})
            return
        self.send_json(200, result)

    def serve_tags(self):
        try:
            with WRITE_LOCK:
                names = list_tags()
        except Exception:
            self.send_json(500, {"error": "tags"})
            return
        self.send_json(200, {"tags": names})

    def serve_resource(self):
        query = parse_qs(urlparse(self.path).query)
        resource_id = (query.get("id") or [""])[0].strip().lower()
        if not NOTE_ID_RE.fullmatch(resource_id):
            self.send_json(400, {"error": "id"})
            return
        download = (query.get("download") or [""])[0] == "1"
        try:
            with WRITE_LOCK:
                record = resource_record(resource_id)
                if not record or not record["available"] or record["path"] is None:
                    self.send_json(404, {"error": "not found"})
                    return
                blob = record["path"]
                size = blob.stat().st_size
                handle = blob.open("rb")
        except OSError:
            self.send_json(404, {"error": "not found"})
            return
        mime = record["mime"]
        unsafe = mime in {"image/svg+xml", "text/html", "application/xhtml+xml"}
        show_inline = mime in IMAGE_MIMES and not download
        content_type = mime if (mime in IMAGE_MIMES or (download and not unsafe)) else "application/octet-stream"
        if unsafe:
            content_type = "application/octet-stream"
        disposition = "inline" if show_inline else "attachment"
        try:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", '%s; filename="%s"' % (disposition, record["name"]))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            while True:
                chunk = handle.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
        finally:
            handle.close()

    def serve_note(self):
        query = parse_qs(urlparse(self.path).query)
        note_id = bare_note_id((query.get("id") or [""])[0])
        if not note_id:
            self.send_json(400, {"error": "id"})
            return
        try:
            with WRITE_LOCK:
                payload = load_note(note_id)
        except Exception:
            self.send_json(404, {"error": "not found"})
            return
        self.send_json(200, payload)

    def serve_board(self):
        try:
            body = json.dumps(
                {"entries": scan_joplin(), "folder": str(JOPLIN)},
                ensure_ascii=False,
            ).encode("utf-8")
            status = 200
        except Exception:
            body = b'{"error":"scan failed"}'
            status = 500
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        try:
            line = fmt % args
        except Exception:
            line = "request"
        sys.stderr.write("request %s\n" % line.split("\n", 1)[0][:200])


def main():
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    sys.stderr.write("listening http://%s:%s/\n" % (HOST, PORT))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
