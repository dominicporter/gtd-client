/* GTD import.
   Reads Joplin file-system sync items, or a folder of markdown notebooks.
   Returns titles, notebook (Action Pending / Completed / Cabinet), and tags.
   Note body text is never copied onto a card. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.GTD = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const COLUMNS = [
    { id: "daily", label: "Daily", tag: "!Daily", hint: "!Daily" },
    { id: "weekly", label: "Weekly", tag: "!Weekly", hint: "!Weekly" },
    { id: "inbox", label: "Inbox", tag: null, hint: "no horizon tag" },
    { id: "now", label: "1 Now", tag: "1-now", hint: "1-now" },
    { id: "next", label: "2 Next", tag: "2-next", hint: "2-next" },
    { id: "soon", label: "3 Soon", tag: "3-Soon", hint: "3-Soon" },
    { id: "later", label: "4 Later", tag: "4-Later", hint: "4-Later" },
    { id: "someday", label: "5 Someday", tag: "5-Someday", hint: "5-Someday" },
    { id: "waiting", label: "6 Waiting", tag: "6-Waiting", hint: "6-Waiting" },
  ];

  /* Notebook names, compared after lowercasing and turning _ or - into spaces.
     A name that contains both "action" and "pending" also counts as Action Pending. */
  const NOTEBOOKS = {
    pending: ["action pending", "actions pending", "pending actions", "pending"],
    completed: ["completed", "complete", "done"],
    cabinet: ["cabinet", "cabinets"],
  };

  const HORIZON_RULES = [
    { id: "daily", re: /^!\s*daily$/i },
    { id: "weekly", re: /^!\s*weekly$/i },
    { id: "now", re: /^1[\s_-]*now$/i },
    { id: "next", re: /^2[\s_-]*next$/i },
    { id: "soon", re: /^3[\s_-]*soon$/i },
    { id: "later", re: /^4[\s_-]*later$/i },
    { id: "someday", re: /^5[\s_-]*someday$/i },
    { id: "waiting", re: /^6[\s_-]*waiting$/i },
  ];

  const PROP_KEYS = new Set([
    "type_",
    "id",
    "parent_id",
    "note_id",
    "tag_id",
    "deleted_time",
    "encryption_applied",
  ]);

  function normalizeName(name) {
    return String(name || "")
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ");
  }

  function notebookKind(name) {
    const n = normalizeName(name);
    if (!n) return null;
    for (const kind of Object.keys(NOTEBOOKS)) {
      if (NOTEBOOKS[kind].indexOf(n) !== -1) return kind;
    }
    if (n.indexOf("action") !== -1 && n.indexOf("pending") !== -1) return "pending";
    return null;
  }

  function horizonOf(tag) {
    const value = String(tag || "").trim();
    for (let i = 0; i < HORIZON_RULES.length; i++) {
      if (HORIZON_RULES[i].re.test(value)) return HORIZON_RULES[i].id;
    }
    return null;
  }

  function columnForTags(tags) {
    const list = Array.isArray(tags) ? tags : [];
    for (let i = 0; i < HORIZON_RULES.length; i++) {
      const rule = HORIZON_RULES[i];
      for (let j = 0; j < list.length; j++) {
        if (rule.re.test(String(list[j]).trim())) return rule.id;
      }
    }
    return "inbox";
  }

  function withHorizon(tags, columnId) {
    const kept = [];
    const list = Array.isArray(tags) ? tags : [];
    for (let i = 0; i < list.length; i++) {
      const tag = String(list[i]).trim();
      if (!tag || horizonOf(tag)) continue;
      kept.push(tag);
    }
    const column = COLUMNS.find(function (col) { return col.id === columnId; });
    if (column && column.tag) kept.push(column.tag);
    return kept;
  }

  function stripBom(value) {
    const text = String(value || "");
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  }

  function basename(path) {
    const parts = String(path || "").split("/");
    return parts[parts.length - 1] || "";
  }

  function shouldSkipPath(path) {
    const parts = String(path || "").split("/");
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (part.charAt(0) === ".") return true;
      if (part === "resources" || part === "locks" || part === "temp") return true;
    }
    return false;
  }

  function isMarkdownPath(path) {
    return /\.(md|markdown)$/i.test(basename(path));
  }

  /* Properties sit at the end of a Joplin sync file. Only a short allow-list
     is kept. encryption_cipher_text and the note body are ignored. */
  function readProps(chunk) {
    const lines = stripBom(chunk).split(/\r?\n/);
    let end = lines.length - 1;
    while (end >= 0 && lines[end].trim() === "") end--;
    if (end < 0) return null;
    const props = {};
    let sawType = false;
    let encrypted = false;
    for (let i = end; i >= 0; i--) {
      const line = lines[i].trim();
      if (line === "") break;
      const cut = line.indexOf(":");
      if (cut <= 0) {
        return sawType ? { props: props, encrypted: encrypted } : null;
      }
      const key = line.slice(0, cut).trim();
      if (!/^[A-Za-z0-9_]+$/.test(key)) {
        return sawType ? { props: props, encrypted: encrypted } : null;
      }
      const value = line.slice(cut + 1).trim();
      if (key === "encryption_cipher_text") encrypted = encrypted || value !== "";
      if (key === "encryption_applied" && value === "1") encrypted = true;
      if (PROP_KEYS.has(key)) props[key] = value;
      if (key === "type_") sawType = true;
    }
    if (!sawType) return null;
    return { props: props, encrypted: encrypted };
  }

function joplinTitle(head) {
  const lines = stripBom(head).split(/\r?\n/);
  const title = (lines[0] || "").trim();
  if (!title) return "";
  /* A real note title is followed by a blank line, even when it contains a colon.
     Prop-only items (note tags, encrypted items) start straight in with key: value. */
  const titleBlock = lines.length > 1 && lines[1].trim() === "";
  if (!titleBlock && /^[A-Za-z0-9_]+:/.test(title)) return "";
  return title.slice(0, 300);
}

  function frontMatter(head) {
    const text = stripBom(head);
    if (text.slice(0, 3) !== "---") return "";
    const end = text.indexOf("\n---");
    if (end < 0) return "";
    return text.slice(text.indexOf("\n") + 1, end);
  }

  function cleanTag(value) {
    return String(value || "").trim().replace(/^['"]|['"]$/g, "").trim();
  }

  function splitTagList(raw) {
    let text = String(raw || "").trim();
    if (!text) return [];
    if (text.charAt(0) === "[" && text.charAt(text.length - 1) === "]") {
      text = text.slice(1, -1);
    }
    return text.split(",").map(cleanTag).filter(function (tag) {
      return tag && tag.length <= 80;
    });
  }

  function tagsFromFrontMatter(head) {
    const block = frontMatter(head);
    if (!block) return [];
    const lines = block.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^tags:\s*(.*)$/);
      if (!match) continue;
      const rest = match[1].trim();
      if (rest) return splitTagList(rest);
      const tags = [];
      for (let j = i + 1; j < lines.length; j++) {
        const item = lines[j].match(/^\s*-\s+(.+)$/);
        if (!item) break;
        const tag = cleanTag(item[1]);
        if (tag && tag.length <= 80) tags.push(tag);
      }
      return tags;
    }
    return [];
  }

  function titleFromFolderHead(head, path) {
    const text = stripBom(head);
    const end = text.indexOf("\n---");
    const searchFrom = text.slice(0, 3) === "---" && end >= 0 ? text.slice(end + 4) : text;
    const lines = searchFrom.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^#{1,6}[ \t]+(\S.*?)\s*$/);
      if (!match) continue;
      const title = match[1].replace(/\s+#+\s*$/, "").trim();
      if (title) return title.slice(0, 300);
    }
    const file = basename(path).replace(/\.(md|markdown)$/i, "").trim();
    return file.slice(0, 300);
  }

  function notebookFromPath(path) {
    const parts = String(path || "").split("/");
    parts.pop();
    for (let i = 0; i < parts.length; i++) {
      const kind = notebookKind(parts[i]);
      if (kind) return kind;
    }
    return null;
  }

  function hashId(prefix, value) {
    let hash = 2166136261;
    const text = String(value || "");
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return prefix + (hash >>> 0).toString(16);
  }

  function uniqueId(prefix, value, used) {
    let id = hashId(prefix, value);
    let n = 2;
    while (used.has(id)) {
      id = hashId(prefix, value + "\n" + n);
      n += 1;
    }
    used.add(id);
    return id;
  }

  function makeCard(id, title, list, tags) {
    return {
      id: id,
      title: title,
      list: list,
      tags: tags,
      origin: "import",
    };
  }

  function emptyStats(mode) {
    return {
      mode: mode,
      pending: 0,
      completed: 0,
      cabinet: 0,
      skippedOtherNotebook: 0,
      skippedDeleted: 0,
      skippedEncrypted: 0,
      skippedEmptyTitle: 0,
    };
  }

  function tally(stats, list) {
    if (list === "completed") stats.completed += 1;
    else if (list === "cabinet") stats.cabinet += 1;
    else stats.pending += 1;
  }

  function topFolderTitle(folders, id) {
    let current = folders.get(id);
    const seen = new Set();
    while (current && current.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      const parent = folders.get(current.parentId);
      if (!parent) break;
      current = parent;
    }
    return current ? current.title : "";
  }

  function cardsFromJoplin(items) {
    const stats = emptyStats("joplin");
    const folders = new Map();
    const tags = new Map();
    const links = [];
    const notes = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      if (item.deleted && item.type !== 1) continue;
      if (item.type === 2) {
        if (item.deleted) continue;
        folders.set(item.id, { id: item.id, title: item.title, parentId: item.parentId });
      } else if (item.type === 5) {
        if (!item.deleted && item.title) tags.set(item.id, item.title);
      } else if (item.type === 6) {
        if (!item.deleted && item.noteId && item.tagId) links.push({ noteId: item.noteId, tagId: item.tagId });
      } else if (item.type === 1) {
        if (item.encrypted) {
          stats.skippedEncrypted += 1;
          continue;
        }
        notes.push(item);
      }
    }

    const tagsByNote = new Map();
    for (let i = 0; i < links.length; i++) {
      const name = tags.get(links[i].tagId);
      if (!name) continue;
      if (!tagsByNote.has(links[i].noteId)) tagsByNote.set(links[i].noteId, []);
      tagsByNote.get(links[i].noteId).push(name);
    }

    const used = new Set();
    const cards = [];
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const folderTitle = topFolderTitle(folders, note.parentId);
      const kind = notebookKind(folderTitle);
      if (!kind) {
        if (note.deleted) stats.skippedDeleted += 1;
        else stats.skippedOtherNotebook += 1;
        continue;
      }
      const title = (note.title || "").trim();
      if (!title) {
        stats.skippedEmptyTitle += 1;
        continue;
      }
      const list = note.deleted ? "bin" : (kind === "pending" ? "pending" : kind);
      const cardTags = (tagsByNote.get(note.id) || []).filter(function (tag) {
        return tag && tag.length <= 80;
      });
      const id = note.id ? "joplin:" + note.id : uniqueId("joplin:", title, used);
      const card = makeCard(id, title.slice(0, 300), list, cardTags);
      if (note.attachment) card.attachment = true;
      cards.push(card);
      tally(stats, list);
    }
    return { cards: cards, stats: stats };
  }

  function itemFromParts(entry) {
    const parsed = readProps(entry.tail || entry.head || "");
    if (!parsed) return null;
    const props = parsed.props;
    const type = Number(props.type_);
    if (!type) return null;
    const deleted = props.deleted_time != null && props.deleted_time !== "" && props.deleted_time !== "0";
    return {
      type: type,
      id: props.id || "",
      parentId: props.parent_id || "",
      noteId: props.note_id || "",
      tagId: props.tag_id || "",
      title: parsed.encrypted ? "" : joplinTitle(entry.head || ""),
      deleted: deleted,
      encrypted: parsed.encrypted,
      attachment: entry.attachment === true,
    };
  }

  function cardFromFolder(entry, used) {
    if (!isMarkdownPath(entry.path)) return null;
    const kind = notebookFromPath(entry.path);
    if (!kind) return { skip: "notebook" };
    const title = titleFromFolderHead(entry.head || "", entry.path);
    if (!title) return { skip: "title" };
    const list = kind === "pending" ? "pending" : kind;
    const card = makeCard(uniqueId("file-", entry.path, used), title, list, tagsFromFrontMatter(entry.head || ""));
    if (entry.attachment) card.attachment = true;
    return { card: card };
  }

  function importFromParts(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const usable = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i] || {};
      const path = String(entry.path || "");
      if (!path || shouldSkipPath(path) || !isMarkdownPath(path)) continue;
      usable.push({
        path: path,
        head: String(entry.head || ""),
        tail: String(entry.tail == null ? entry.head || "" : entry.tail),
        attachment: entry.attachment === true,
      });
    }

    let hexNamed = 0;
    let typed = 0;
    const items = [];
    for (let i = 0; i < usable.length; i++) {
      if (/^[a-f0-9]{32}\.md$/i.test(basename(usable[i].path))) hexNamed += 1;
      const item = itemFromParts(usable[i]);
      items.push(item);
      if (item && (item.type === 1 || item.type === 2 || item.type === 5 || item.type === 6)) typed += 1;
    }

    const joplinMode = (hexNamed >= 1 && typed >= 1) || (usable.length >= 2 && typed / usable.length >= 0.5);
    if (joplinMode) {
      const result = cardsFromJoplin(items);
      return { cards: result.cards, stats: result.stats };
    }

    const stats = emptyStats("folder");
    const used = new Set();
    const cards = [];
    for (let i = 0; i < usable.length; i++) {
      const built = cardFromFolder(usable[i], used);
      if (!built) continue;
      if (built.skip === "notebook") {
        stats.skippedOtherNotebook += 1;
        continue;
      }
      if (built.skip === "title") {
        stats.skippedEmptyTitle += 1;
        continue;
      }
      cards.push(built.card);
      tally(stats, built.card.list);
    }
    return { cards: cards, stats: stats };
  }

  function sanitizeCard(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.title !== "string") return null;
    const title = raw.title.trim().slice(0, 300);
    if (!title) return null;
    const list = raw.list === "completed" || raw.list === "cabinet" || raw.list === "bin" ? raw.list : "pending";
    const tags = [];
    if (Array.isArray(raw.tags)) {
      for (let i = 0; i < raw.tags.length; i++) {
        if (typeof raw.tags[i] !== "string") continue;
        const tag = raw.tags[i].trim();
        if (tag && tag.length <= 80) tags.push(tag);
      }
    }
    const origin = raw.origin === "import" || raw.origin === "sample" ? raw.origin : "local";
    const id = typeof raw.id === "string" && raw.id && raw.id.length <= 80 ? raw.id : "";
    const card = { id: id, title: title, list: list, tags: tags, origin: origin };
    if (raw.attachment === true) card.attachment = true;
    return card;
  }

  return {
    COLUMNS: COLUMNS,
    NOTEBOOKS: NOTEBOOKS,
    notebookKind: notebookKind,
    horizonOf: horizonOf,
    columnForTags: columnForTags,
    withHorizon: withHorizon,
    importFromParts: importFromParts,
    sanitizeCard: sanitizeCard,
  };
});
