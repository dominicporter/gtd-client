#!/usr/bin/env python3
"""Serve the GTD board and a metadata-only scan of the Joplin sync folder.

The /api/board payload is titles, notebook ids, and tags. Note bodies,
diffs, and ciphertext are never put in the response or the log.
"""

import json
import re
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
JOPLIN = Path("/path/to/joplin")
HOST = "127.0.0.1"
PORT = 8765

KEEP_TYPES = {"1", "2", "5", "6"}
TAIL_KEYS = ("id", "parent_id", "note_id", "tag_id", "deleted_time", "encryption_applied", "type_")
KEY_RE = re.compile(r"^[A-Za-z0-9_]+$")
PROP_LINE_RE = re.compile(r"^[A-Za-z0-9_]+:")
NOTE_ID_RE = re.compile(r"^[a-f0-9]{32}$")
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
    return {
        "path": path.name,
        "head": (title + "\n\n") if title else "",
        "tail": "\n".join(kept) + "\n",
    }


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
    if props.get("type_") not in {"1", "6"}:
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


class Catalog:
    def __init__(self):
        self.ready = False
        self.folders = {}
        self.tags = {}
        self.links = {}

    def load(self):
        folders = {}
        tags = {}
        links = {}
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
            if kind == "2" and not deleted and not props.get("parent_id", "").strip():
                title = lines[0].strip() if len(lines) > 1 and lines[1].strip() == "" else ""
                key = notebook_key(title)
                if key and key not in folders:
                    folders[key] = item_id
            elif kind == "5" and not deleted:
                title = lines[0].strip() if len(lines) > 1 and lines[1].strip() == "" else ""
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
        self.links = links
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
        if self.path.split("?", 1)[0] == "/api/board":
            self.serve_board()
            return
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path not in {"/api/move", "/api/add"}:
            self.send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length < 0 or length > 65536:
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
                ensure_catalog()
                if path == "/api/add":
                    result = create_note(data.get("title"), str(data.get("column") or "inbox"))
                else:
                    result = apply_move(data)
        except Exception:
            self.send_json(400, {"error": "not saved"})
            return
        self.send_json(200, result)

    def serve_board(self):
        try:
            body = json.dumps({"entries": scan_joplin()}, ensure_ascii=False).encode("utf-8")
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
