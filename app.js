(function () {
  const GTD = window.GTD;
  const KEY = "gtd.board.v1";

  const SAMPLE = [
    ["sample-d1", "Review today's calendar", "pending", ["!Daily", "Work", "@Home"]],
    ["sample-d2", "Clear the inbox to zero", "pending", ["!Daily", "Personal", "@Home"]],
    ["sample-d3", "Write a short daily log", "pending", ["!Daily", "Personal", "@Riona"]],
    ["sample-w1", "Plan the week ahead", "pending", ["!Weekly", "Work", "@Home"]],
    ["sample-w2", "Review items marked waiting", "pending", ["!Weekly", "Personal"]],
    ["sample-w3", "Tidy one downloads folder", "pending", ["!Weekly", "Personal", "@Home"]],
    ["sample-i1", "Capture an idea about focus", "pending", ["Personal"]],
    ["sample-i2", "Call to book a checkup", "pending", ["Personal", "@Town"]],
    ["sample-i3", "Look up weekend train times", "pending", ["Personal", "@TAC"]],
    ["sample-i4", "Unsorted capture", "pending", []],
    ["sample-n1", "Finish the budget spreadsheet", "pending", ["1-now", "Work", "@Home"]],
    ["sample-n2", "Reply about the flat", "pending", ["1-now", "Flats", "@Home"]],
    ["sample-n3", "Book a routine appointment", "pending", ["1-now", "Personal", "@Town"]],
    ["sample-x1", "Update the one-page resume", "pending", ["2-next", "Work", "@TAC"]],
    ["sample-x2", "Compare two desk options", "pending", ["2-next", "Work", "@Home"]],
    ["sample-x3", "Order replacement filters", "pending", ["2-next", "Flats", "@Home"]],
    ["sample-s1", "Plan a weekend walk", "pending", ["3-Soon", "Personal", "@Riona"]],
    ["sample-s2", "Back up last month's photos", "pending", ["3-Soon", "Personal", "@Home"]],
    ["sample-s3", "Renew a library card", "pending", ["3-Soon", "Personal", "@Town"]],
    ["sample-l1", "Learn a few Spanish phrases", "pending", ["4-Later", "Personal"]],
    ["sample-l2", "Sort one shelf", "pending", ["4-Later", "Personal", "@Home"]],
    ["sample-l3", "Compare energy tariffs", "pending", ["4-Later", "Flats", "@TAC"]],
    ["sample-m1", "Visit a city for the first time", "pending", ["5-Someday", "Personal"]],
    ["sample-m2", "Try a beginner class", "pending", ["5-Someday", "Personal", "@Town"]],
    ["sample-m3", "Read one long novel", "pending", ["5-Someday", "Personal", "@Home"]],
    ["sample-g1", "Waiting on an insurance quote", "pending", ["6-Waiting", "Flats"]],
    ["sample-g2", "Waiting on a parcel", "pending", ["6-Waiting", "Personal", "@Home"]],
    ["sample-g3", "Waiting on a written reply", "pending", ["6-Waiting", "AR", "@Town"]],
    ["sample-c1", "Submitted the form", "completed", ["Work", "@TAC"]],
    ["sample-c2", "Bought stationery", "completed", ["Personal", "@Town"]],
    ["sample-b1", "Reference: printer model", "cabinet", ["Work", "@Home"]],
    ["sample-b2", "Old warranty note", "cabinet", ["Flats"]],
  ];

  const stage = document.getElementById("stage");
  const statusEl = document.getElementById("status");
  const confirmEl = document.getElementById("confirm");
  const notePanel = document.getElementById("note");
  const noteTitle = document.getElementById("note-title");
  const noteTags = document.getElementById("note-tags");
  const tagForm = document.getElementById("tag-form");
  const tagInput = document.getElementById("tag-input");
  const tagList = document.getElementById("tag-list");
  const tagDelete = document.getElementById("tag-delete");
  const noteView = document.getElementById("note-view");
  const noteEditor = document.getElementById("note-edit");
  const noteEditBtn = document.getElementById("note-edit-btn");
  const noteSave = document.getElementById("note-save");
  const noteCancel = document.getElementById("note-cancel");
  const noteClose = document.getElementById("note-close");
  const areaRow = document.getElementById("area-filters");
  const contextRow = document.getElementById("context-filters");
  const addForm = document.getElementById("add-form");
  const binActions = document.getElementById("bin-actions");
  const addTitle = document.getElementById("add-title");
  const addColumn = document.getElementById("add-column");
  const settingsBtn = document.getElementById("settings-btn");
  const settingsPanel = document.getElementById("settings");
  const settingsFolder = document.getElementById("settings-folder");
  const settingsError = document.getElementById("settings-error");

  let cards = [];
  let view = "board";
  let area = "";
  let context = "";
  let statusText = "";
  let persisted = false;
  let boardSource = "sample";
  let noteId = "";
  let noteBody = "";
  let noteResources = {};
  let noteEditing = false;
  let noteToken = 0;
  let openTimer = 0;
  let skipOpenClick = false;
  let knownTags = [];
  let notesFolder = "";
  let settingsBusy = false;

  function sampleCards() {
    return SAMPLE.map(function (row) {
      return { id: row[0], title: row[1], list: row[2], tags: row[3].slice(), origin: "sample" };
    });
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return "local-" + crypto.randomUUID();
    return "local-" + Date.now().toString(16) + Math.random().toString(16).slice(2);
  }

  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sameTag(a, b) {
    return String(a).toLowerCase() === String(b).toLowerCase();
  }

  function tagKind(tag) {
    if (GTD.horizonOf(tag)) return "horizon";
    if (String(tag).charAt(0) === "@") return "context";
    return "area";
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return sampleCards();
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.cards)) return sampleCards();
      const next = [];
      for (let i = 0; i < data.cards.length; i++) {
        const card = GTD.sanitizeCard(data.cards[i]);
        if (!card) continue;
        if (!card.id) card.id = newId();
        next.push(card);
      }
      if (!next.length) return sampleCards();
      persisted = true;
      return next;
    } catch (err) {
      return sampleCards();
    }
  }

  function save() {
    const payload = {
      version: 1,
      cards: cards.map(function (card) {
        const stored = {
          id: card.id,
          title: card.title,
          list: card.list,
          tags: card.tags.slice(),
          origin: card.origin,
        };
        if (card.attachment) stored.attachment = true;
        return stored;
      }),
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(payload));
      persisted = true;
    } catch (err) {
      statusText = "This browser blocked saving the board.";
    }
  }

  function setStatus(text) {
    statusText = text;
    statusEl.textContent = text;
  }

  function counts() {
    let pending = 0;
    let completed = 0;
    let cabinet = 0;
    let bin = 0;
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].list === "completed") completed += 1;
      else if (cards[i].list === "cabinet") cabinet += 1;
      else if (cards[i].list === "bin") bin += 1;
      else pending += 1;
    }
    return { pending: pending, completed: completed, cabinet: cabinet, bin: bin };
  }

  function baseStatus() {
    const n = counts();
    const source = boardSource === "notes" ? "from the notes folder" : boardSource === "folder" ? "from a notes folder" : persisted && boardSource !== "sample" ? "saved in this browser" : "sample board";
    const bits = [n.pending + " on the board", n.completed + " completed", n.cabinet + " in the cabinet", n.bin + " in the bin", source];
    if (area) bits.push(area);
    if (context) bits.push(context);
    return bits.join(" · ");
  }

  function passesFilter(card) {
    let areaOk = !area;
    let contextOk = !context;
    for (let i = 0; i < card.tags.length; i++) {
      if (!areaOk && tagKind(card.tags[i]) === "area" && sameTag(card.tags[i], area)) areaOk = true;
      if (!contextOk && tagKind(card.tags[i]) === "context" && sameTag(card.tags[i], context)) contextOk = true;
    }
    return areaOk && contextOk;
  }

  function collectTags(kind) {
    const seen = [];
    for (let i = 0; i < cards.length; i++) {
      for (let j = 0; j < cards[i].tags.length; j++) {
        const tag = cards[i].tags[j];
        if (tagKind(tag) !== kind) continue;
        if (seen.some(function (existing) { return sameTag(existing, tag); })) continue;
        seen.push(tag);
      }
    }
    seen.sort(function (a, b) { return a.localeCompare(b); });
    return seen;
  }

  function reconcileFilters() {
    const areas = collectTags("area");
    const contexts = collectTags("context");
    if (area && !areas.some(function (tag) { return sameTag(tag, area); })) area = "";
    if (context && !contexts.some(function (tag) { return sameTag(tag, context); })) context = "";
  }

  function findCard(id) {
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].id === id) return cards[i];
    }
    return null;
  }

  function pills(card, includeHorizon) {
    const html = [];
    for (let i = 0; i < card.tags.length; i++) {
      const tag = card.tags[i];
      const kind = tagKind(tag);
      if (kind === "horizon" && !includeHorizon) continue;
      html.push('<span class="pill ' + kind + '">' + esc(tag) + "</span>");
    }
    if (!html.length) return "";
    return '<div class="pills">' + html.join("") + "</div>";
  }

  function cardHtml(card, mode) {
    const actions = mode === "bin"
      ? '<button type="button" data-act="restore">Restore</button><button type="button" data-act="delete">Delete</button>'
      : mode === "board"
      ? '<button type="button" data-act="done">Done</button><button type="button" data-act="cabinet">Cabinet</button><button type="button" data-act="remove">Remove</button>'
      : '<button type="button" data-act="restore">Restore</button><button type="button" data-act="remove">Remove</button>';
    const openClass = card.id === noteId ? " is-open" : "";
    const clip = card.attachment
      ? '<span class="paperclip" title="Has a file attached"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M16.5 7.2v8.3a4.5 4.5 0 0 1-9 0V6.4a3 3 0 0 1 6 0v8.2a1.5 1.5 0 0 1-3 0V7.4"/></svg></span>'
      : "";
    return (
      '<article class="card' + openClass + '" data-id="' + esc(card.id) + '"' + (mode === "board" ? ' draggable="true"' : "") + ' aria-label="' + esc(card.title) + (card.attachment ? ", has a file attached" : "") + '">' +
        '<h3 class="card-title" tabindex="0"><span class="title-text">' + esc(card.title) + "</span>" + clip + "</h3>" +
        pills(card, mode !== "board") +
        '<div class="card-actions">' + actions + "</div>" +
      "</article>"
    );
  }

  function renderFilters() {
    renderChipRow(areaRow, "Area", collectTags("area"), area, function (value) { area = value; });
    renderChipRow(contextRow, "Context", collectTags("context"), context, function (value) { context = value; });
  }

  function renderChipRow(row, label, tags, selected, onPick) {
    row.replaceChildren();
    const name = document.createElement("span");
    name.className = "filter-label";
    name.textContent = label;
    row.appendChild(name);
    row.appendChild(chipButton("All", !selected, function () {
      onPick("");
      statusText = "";
      render();
    }));
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      row.appendChild(chipButton(tag, sameTag(tag, selected), function () {
        onPick(sameTag(tag, selected) ? "" : tag);
        statusText = "";
        render();
      }));
    }
  }

  function chipButton(label, on, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chip" + (on ? " is-on" : "");
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  function renderViews() {
    const filtered = cards.filter(passesFilter);
    let completed = 0;
    let cabinet = 0;
    let bin = 0;
    for (let i = 0; i < filtered.length; i++) {
      if (filtered[i].list === "completed") completed += 1;
      else if (filtered[i].list === "cabinet") cabinet += 1;
      else if (filtered[i].list === "bin") bin += 1;
    }
    const boardBtn = document.getElementById("view-board");
    const completedBtn = document.getElementById("view-completed");
    const cabinetBtn = document.getElementById("view-cabinet");
    const binBtn = document.getElementById("view-bin");
    boardBtn.className = view === "board" ? "is-active" : "";
    completedBtn.className = view === "completed" ? "is-active" : "";
    cabinetBtn.className = view === "cabinet" ? "is-active" : "";
    binBtn.className = view === "bin" ? "is-active" : "";
    boardBtn.textContent = "Board";
    completedBtn.textContent = "Completed (" + completed + ")";
    cabinetBtn.textContent = "Cabinet (" + cabinet + ")";
    binBtn.textContent = "Bin (" + bin + ")";
    boardBtn.setAttribute("aria-selected", view === "board" ? "true" : "false");
    completedBtn.setAttribute("aria-selected", view === "completed" ? "true" : "false");
    cabinetBtn.setAttribute("aria-selected", view === "cabinet" ? "true" : "false");
    binBtn.setAttribute("aria-selected", view === "bin" ? "true" : "false");
    addForm.hidden = view !== "board";
    binActions.hidden = view !== "bin";
  }

  function renderBoard() {
    const board = document.createElement("div");
    board.className = "board";
    for (let i = 0; i < GTD.COLUMNS.length; i++) {
      const column = GTD.COLUMNS[i];
      const mine = [];
      for (let j = 0; j < cards.length; j++) {
        const card = cards[j];
        if (card.list !== "pending") continue;
        if (GTD.columnForTags(card.tags) !== column.id) continue;
        if (!passesFilter(card)) continue;
        mine.push(card);
      }
      const section = document.createElement("section");
      section.className = "column";
      section.dataset.column = column.id;
      const cardsHtml = mine.map(function (card) { return cardHtml(card, "board"); }).join("");
      section.innerHTML =
        '<header class="column-head"><div><strong>' + esc(column.label) + '</strong><span class="column-tag">' + esc(column.hint) + '</span></div><span class="count">' + mine.length + "</span></header>" +
        '<div class="column-body">' + (cardsHtml || '<div class="drop-hint">Drop a card</div>') + "</div>";
      board.appendChild(section);
    }
    stage.replaceChildren(board);
  }

  function renderList(listName, emptyText, mode) {
    const wrap = document.createElement("div");
    wrap.className = "list-view";
    const mine = [];
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].list !== listName) continue;
      if (!passesFilter(cards[i])) continue;
      mine.push(cards[i]);
    }
    if (!mine.length) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = emptyText;
      wrap.appendChild(empty);
    } else {
      wrap.innerHTML = mine.map(function (card) { return cardHtml(card, mode || "list"); }).join("");
    }
    stage.replaceChildren(wrap);
  }

  function render() {
    reconcileFilters();
    renderFilters();
    renderViews();
    if (view === "completed") renderList("completed", "Completed is empty.");
    else if (view === "cabinet") renderList("cabinet", "Cabinet is empty.");
    else if (view === "bin") renderList("bin", "The bin is empty.", "bin");
    else renderBoard();
    statusEl.textContent = statusText || baseStatus();
    syncOpenNote();
  }

  function bareNoteId(card) {
    const id = String(card && card.id || "");
    return id.indexOf("note:") === 0 ? id.slice(5) : "";
  }

  function persistMove(card, body, undo) {
    if (!bareNoteId(card)) {
      undo();
      setStatus("That card is not in the notes folder.");
      return;
    }
    fetch("/api/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ id: card.id }, body)),
    }).then(function (response) {
      if (!response.ok) throw new Error("status");
    }).catch(function () {
      undo();
      setStatus("Could not write that change into the notes folder.");
    });
  }

  function moveToColumn(id, columnId) {
    const card = findCard(id);
    if (!card) return;
    const prev = { list: card.list, tags: card.tags.slice() };
    card.list = "pending";
    card.tags = GTD.withHorizon(card.tags, columnId);
    cards = cards.filter(function (item) { return item.id !== id; });
    cards.push(card);
    save();
    view = "board";
    render();
    const column = GTD.COLUMNS.find(function (item) { return item.id === columnId; });
    const hidden = !passesFilter(card);
    setStatus("Moved “" + card.title + "” to " + (column ? column.label : "Inbox") + (hidden ? ". The current filter hides it." : "."));
    persistMove(card, { column: columnId }, function () {
      card.list = prev.list;
      card.tags = prev.tags;
      save();
      render();
    });
  }

  function showBoard() { view = "board"; render(); setStatus(baseStatus()); }
  function showCompleted() { view = "completed"; render(); setStatus(baseStatus()); }
  function showCabinet() { view = "cabinet"; render(); setStatus(baseStatus()); }
  function showBin() { view = "bin"; render(); setStatus(baseStatus()); }

  function postBin(payload) {
    return fetch("/api/bin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    });
  }

  function trashCard(card) {
    if (!bareNoteId(card)) {
      card.list = "bin";
      save();
      render();
      setStatus("Moved “" + card.title + "” to the bin.");
      return;
    }
    const prev = card.list;
    card.list = "bin";
    save();
    render();
    setStatus("Moved “" + card.title + "” to the bin.");
    postBin({ id: card.id, op: "trash" }).catch(function () {
      card.list = prev;
      save();
      render();
      setStatus("Could not move “" + card.title + "” to the bin.");
    });
  }

  function restoreCard(card) {
    if (!bareNoteId(card)) {
      card.list = "pending";
      view = "board";
      save();
      render();
      setStatus("Restored “" + card.title + "” to the board.");
      return;
    }
    setStatus("Restoring “" + card.title + "”…");
    postBin({ id: card.id, op: "restore" }).then(function (data) {
      card.list = data.list === "completed" || data.list === "cabinet" ? data.list : "pending";
      save();
      render();
      const place = card.list === "completed" ? "Completed" : card.list === "cabinet" ? "Cabinet" : "the board";
      setStatus("Restored “" + card.title + "” to " + place + ".");
    }).catch(function () {
      setStatus("Could not restore “" + card.title + "”.");
    });
  }

  function deleteCard(card) {
    ask("Delete “" + card.title + "” permanently?", "Delete", function () {
      const previous = cards.slice();
      cards = cards.filter(function (item) { return item.id !== card.id; });
      if (noteId === card.id) hideNote();
      save();
      render();
      if (!bareNoteId(card)) {
        setStatus("Deleted “" + card.title + "”.");
        return;
      }
      postBin({ id: card.id, op: "delete" }).then(function () {
        setStatus("Deleted “" + card.title + "”.");
      }).catch(function () {
        cards = previous;
        save();
        render();
        setStatus("Could not delete “" + card.title + "”.");
      });
    });
  }

  function restoreAll() {
    const binned = cards.filter(function (card) { return card.list === "bin"; });
    if (!binned.length) {
      setStatus("The bin is empty.");
      return;
    }
    setStatus("Restoring " + binned.length + " from the bin…");
    postBin({ op: "restore-all" }).then(function (data) {
      const lists = {};
      const restored = Array.isArray(data.cards) ? data.cards : [];
      for (let i = 0; i < restored.length; i++) {
        if (restored[i] && restored[i].id) lists[restored[i].id] = restored[i].list;
      }
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].list !== "bin") continue;
        const next = lists[cards[i].id];
        if (!next) continue;
        cards[i].list = next === "completed" || next === "cabinet" ? next : "pending";
      }
      save();
      render();
      setStatus("Restored " + restored.length + " from the bin.");
    }).catch(function () {
      setStatus("Could not restore the bin.");
    });
  }

  function emptyBin() {
    const binned = cards.filter(function (card) { return card.list === "bin"; });
    if (!binned.length) {
      setStatus("The bin is empty.");
      return;
    }
    ask("Permanently delete everything in the bin?", "Empty bin", function () {
      const kept = cards.filter(function (card) { return card.list !== "bin"; });
      cards = kept;
      if (noteId && !findCard(noteId)) hideNote();
      save();
      render();
      postBin({ op: "empty" }).then(function (data) {
        const n = data.ids ? data.ids.length : binned.length;
        setStatus("Deleted " + n + " from the bin.");
      }).catch(function () {
        cards = kept.concat(binned);
        save();
        render();
        setStatus("Could not empty the bin.");
      });
    });
  }

  function ask(text, yesLabel, onYes) {
    confirmEl.hidden = false;
    confirmEl.replaceChildren();
    const message = document.createElement("p");
    message.textContent = text;
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = "primary";
    yes.textContent = yesLabel;
    yes.addEventListener("click", function () {
      confirmEl.hidden = true;
      onYes();
    });
    const no = document.createElement("button");
    no.type = "button";
    no.className = "ghost";
    no.textContent = "Cancel";
    no.addEventListener("click", function () { confirmEl.hidden = true; });
    confirmEl.append(message, yes, no);
  }

  function applyImport(result, source) {
    cards = result.cards;
    view = "board";
    area = "";
    context = "";
    boardSource = source || "folder";
    save();
    render();
    const stats = result.stats;
    const parts = [
      (boardSource === "notes" ? folderName() : "Imported") + " · " + result.cards.length + " titles",
      stats.pending + " on the board",
      stats.completed + " completed",
      stats.cabinet + " in the cabinet",
    ];
    if (stats.skippedOtherNotebook) parts.push(stats.skippedOtherNotebook + " outside those notebooks");
    if (stats.skippedEncrypted) parts.push(stats.skippedEncrypted + " encrypted");
    parts.push("titles, notebooks, and tags only");
    setStatus(parts.join(" · "));
  }

  function folderName() {
    const parts = String(notesFolder || "").split(/[/\\]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : "Notes";
  }

  function beginRename(id, titleEl) {
    const card = findCard(id);
    if (!card || titleEl.querySelector("input")) return;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "title-input";
    input.value = card.title;
    input.maxLength = 300;
    titleEl.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    function commit() {
      if (done) return;
      done = true;
      const next = input.value.trim().slice(0, 300);
      if (next) card.title = next;
      save();
      render();
      setStatus(next ? "Renamed to “" + next + "”." : baseStatus());
    }
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        done = true;
        render();
      }
    });
    input.addEventListener("blur", commit);
  }

  function safeUrl(value) {
    const trimmed = String(value || "").replace(/[),.;]+$/, "");
    try {
      const url = new URL(trimmed);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      return url.href;
    } catch (err) {
      return "";
    }
  }

  function readResources(data) {
    const out = {};
    const raw = data && data.resources;
    if (!raw || typeof raw !== "object") return out;
    const ids = Object.keys(raw);
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (!/^[a-f0-9]{32}$/.test(id)) continue;
      const item = raw[id];
      if (!item || typeof item !== "object") continue;
      out[id] = {
        name: typeof item.name === "string" && item.name ? item.name.slice(0, 180) : "Attachment",
        mime: typeof item.mime === "string" ? item.mime : "",
        image: item.image === true,
        available: item.available === true,
        encrypted: item.encrypted === true,
        size: typeof item.size === "number" && item.size >= 0 ? Math.round(item.size) : null,
      };
    }
    return out;
  }

  function resourceId(value) {
    const match = /^:\/([a-f0-9]{32})$/i.exec(String(value || "").trim());
    return match ? match[1].toLowerCase() : "";
  }

  function resourceUrl(id, download) {
    return "/api/resource?id=" + encodeURIComponent(id) + (download ? "&download=1" : "");
  }

  function dataImageUrl(value) {
    const text = String(value || "").trim();
    if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(text)) return "";
    if (text.length > 1500000) return "";
    return text.replace(/\s+/g, "");
  }

  function filenameFromUrl(href) {
    try {
      const name = new URL(href).pathname.split("/").pop();
      return name ? decodeURIComponent(name).slice(0, 180) : "image";
    } catch (err) {
      return "image";
    }
  }

  function appendWebLink(parent, href, label) {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label || href;
    parent.appendChild(link);
  }

  function formatSize(bytes) {
    const n = Math.round(bytes);
    if (n < 1024) return n + " bytes";
    const kb = n / 1024;
    if (kb < 1024) return (kb < 10 ? kb.toFixed(1).replace(/\.0$/, "") : String(Math.round(kb))) + " KB";
    const mb = kb / 1024;
    if (mb < 1024) return (mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : String(Math.round(mb))) + " MB";
    const gb = mb / 1024;
    return (gb < 10 ? gb.toFixed(1).replace(/\.0$/, "") : String(Math.round(gb))) + " GB";
  }

  function downloadTip(filename, size) {
    const name = filename || "File";
    if (typeof size !== "number" || size < 0) return name;
    return name + " · " + formatSize(size);
  }

  function downloadTipEl() {
    let tip = document.getElementById("download-tip");
    if (tip) return tip;
    tip = document.createElement("div");
    tip.id = "download-tip";
    tip.className = "download-tip";
    tip.hidden = true;
    document.body.appendChild(tip);
    return tip;
  }

  function hideDownloadTip() {
    const tip = document.getElementById("download-tip");
    if (tip) tip.hidden = true;
  }

  function showDownloadTip(event) {
    const text = event.currentTarget.getAttribute("data-tip") || "";
    if (!text) return;
    const tip = downloadTipEl();
    tip.textContent = text;
    tip.hidden = false;
    const rect = event.currentTarget.getBoundingClientRect();
    let left = rect.left;
    const width = tip.offsetWidth;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    if (left < 8) left = 8;
    let top = rect.top - tip.offsetHeight - 6;
    if (top < 8) top = rect.bottom + 6;
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function appendDownload(parent, href, filename, size) {
    const link = document.createElement("a");
    link.className = "note-download";
    link.href = href;
    link.textContent = "Download";
    const tip = downloadTip(filename, size);
    link.setAttribute("data-tip", tip);
    link.title = tip;
    if (filename) link.setAttribute("download", filename);
    if (/^https?:/i.test(href)) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    link.addEventListener("mouseenter", showDownloadTip);
    link.addEventListener("mouseleave", hideDownloadTip);
    link.addEventListener("focus", showDownloadTip);
    link.addEventListener("blur", hideDownloadTip);
    parent.appendChild(link);
  }

  function appendPicture(parent, src, alt, downloadHref, filename, size) {
    const figure = document.createElement("figure");
    figure.className = "note-picture";
    const image = document.createElement("img");
    image.alt = alt || filename || "Image";
    image.src = src;
    image.addEventListener("error", function () { image.hidden = true; });
    figure.appendChild(image);
    appendDownload(figure, downloadHref || src, filename || "", size);
    parent.appendChild(figure);
  }

  function appendFile(parent, name, info, id) {
    const row = document.createElement("div");
    row.className = "note-file";
    const label = document.createElement("span");
    label.textContent = name || "Attachment";
    row.appendChild(label);
    if (info && info.encrypted) {
      const locked = document.createElement("span");
      locked.className = "note-file-note";
      locked.textContent = "Encrypted";
      row.appendChild(locked);
    } else if (info && info.available && id) {
      appendDownload(row, resourceUrl(id, true), info.name || name, info.size);
    } else {
      const missing = document.createElement("span");
      missing.className = "note-file-note";
      missing.textContent = "File not found";
      row.appendChild(missing);
    }
    parent.appendChild(row);
  }

  function appendImageTarget(parent, rawDest, alt) {
    const dest = String(rawDest || "").trim();
    const id = resourceId(dest);
    if (id) {
      const info = noteResources[id];
      const name = (info && info.name) || alt || "Image";
      if (info && info.image) appendPicture(parent, resourceUrl(id, false), alt || name, resourceUrl(id, true), name, info.size);
      else appendFile(parent, name, info, id);
      return;
    }
    const data = dataImageUrl(dest);
    if (data) {
      const payload = data.slice(data.indexOf(",") + 1);
      const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
      appendPicture(parent, data, alt || "Image", data, alt || "image", Math.max(0, Math.floor(payload.length * 3 / 4) - padding));
      return;
    }
    const http = safeUrl(dest);
    if (http) {
      appendPicture(parent, http, alt || "Image", http, filenameFromUrl(http));
      return;
    }
    parent.appendChild(document.createTextNode("![" + (alt || "") + "](" + dest + ")"));
  }

  function paintNote(text) {
    hideDownloadTip();
    noteView.replaceChildren();
    if (!text) {
      const empty = document.createElement("p");
      empty.className = "note-empty";
      empty.textContent = "This note has no details yet.";
      noteView.appendChild(empty);
      return;
    }
    const block = document.createElement("div");
    block.className = "note-text";
    const pattern = /!\[([^\]]*)\]\(([^)\s]+)\)|<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>|\[([^\]]+)\]\((:\/[a-f0-9]{32})\)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>\])]+)/gi;
    let last = 0;
    let match = pattern.exec(text);
    while (match) {
      if (match.index > last) block.appendChild(document.createTextNode(text.slice(last, match.index)));
      if (match[2]) appendImageTarget(block, match[2], match[1] || "");
      else if (match[3] || match[4]) appendImageTarget(block, match[3] || match[4], "");
      else if (match[6]) {
        const id = resourceId(match[6]);
        const info = noteResources[id];
        const name = (info && info.name) || match[5] || "Attachment";
        if (info && info.image) appendPicture(block, resourceUrl(id, false), match[5] || name, resourceUrl(id, true), name, info.size);
        else appendFile(block, match[5] || name, info, id);
      } else if (match[8]) appendWebLink(block, safeUrl(match[8]) || match[8], match[7] || "");
      else if (match[9]) {
        const href = safeUrl(match[9]);
        if (href && /\.(png|jpe?g|gif|webp|bmp|avif)(?:$|\?)/i.test(href)) appendPicture(block, href, "Image", href, filenameFromUrl(href));
        else if (href) appendWebLink(block, href, "");
        else block.appendChild(document.createTextNode(match[0]));
      }
      last = match.index + match[0].length;
      match = pattern.exec(text);
    }
    if (last < text.length) block.appendChild(document.createTextNode(text.slice(last)));
    noteView.appendChild(block);
  }

  function fillTagList() {
    tagList.replaceChildren();
    for (let i = 0; i < knownTags.length; i++) {
      const option = document.createElement("option");
      option.value = knownTags[i];
      tagList.appendChild(option);
    }
  }

  function rememberTag(name) {
    if (!name || GTD.horizonOf(name)) return;
    if (knownTags.some(function (tag) { return sameTag(tag, name); })) return;
    knownTags.push(name);
    knownTags.sort(function (a, b) { return a.localeCompare(b); });
    fillTagList();
  }

  function forgetTag(name) {
    knownTags = knownTags.filter(function (tag) { return !sameTag(tag, name); });
    fillTagList();
  }

  function matchedTag(value) {
    const text = value.trim();
    if (!text) return "";
    for (let i = 0; i < knownTags.length; i++) {
      if (sameTag(knownTags[i], text)) return knownTags[i];
    }
    return "";
  }

  function syncTagDelete() {
    tagDelete.hidden = !matchedTag(tagInput.value);
  }

  function loadKnownTags() {
    fetch("/api/tags", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    }).then(function (data) {
      knownTags = Array.isArray(data.tags) ? data.tags.slice() : [];
      fillTagList();
      syncTagDelete();
    }).catch(function () {
      knownTags = [];
      fillTagList();
    });
  }

  function applyCardTags(card, tags) {
    card.tags = Array.isArray(tags) ? tags.slice() : card.tags;
    save();
    render();
  }

  function postTag(payload) {
    return fetch("/api/tag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) {
      return response.json().then(function (data) {
        if (!response.ok) {
          const error = new Error("status");
          error.code = data && data.error;
          throw error;
        }
        return data;
      });
    });
  }

  function tagError(err, fallback) {
    if (err && err.code === "horizon") {
      setStatus("Drag a card to change its horizon tag.");
      return;
    }
    setStatus(fallback);
  }

  function addTag(name) {
    const card = findCard(noteId);
    const id = bareNoteId(card);
    const text = name.trim();
    if (!card || !id || !text) return;
    postTag({ id: id, add: text }).then(function (data) {
      applyCardTags(card, data.tags);
      const added = (data.tags || []).filter(function (tag) { return sameTag(tag, text); })[0] || text;
      rememberTag(added);
      tagInput.value = "";
      syncTagDelete();
      setStatus("Added “" + added + "”.");
    }).catch(function (err) {
      tagError(err, "Could not add that tag.");
    });
  }

  function removeTag(id, name) {
    const card = findCard(id);
    const fileId = bareNoteId(card);
    if (!card || !fileId) return;
    postTag({ id: fileId, remove: name }).then(function (data) {
      applyCardTags(card, data.tags);
      setStatus("Removed “" + name + "”.");
    }).catch(function (err) {
      tagError(err, "Could not remove that tag.");
    });
  }

  function deleteTag(name) {
    const label = matchedTag(name) || name.trim();
    if (!label) return;
    ask("Delete the “" + label + "” tag from every note?", "Delete tag", function () {
      postTag({ delete: label }).then(function (data) {
        const removed = data.deleted || label;
        forgetTag(removed);
        for (let i = 0; i < cards.length; i++) {
          cards[i].tags = cards[i].tags.filter(function (tag) { return !sameTag(tag, removed); });
        }
        save();
        render();
        tagInput.value = "";
        syncTagDelete();
        setStatus("Deleted the “" + removed + "” tag.");
      }).catch(function (err) {
        tagError(err, "Could not delete that tag.");
      });
    });
  }

  function fillNoteTags(card) {
    noteTags.replaceChildren();
    const fileId = bareNoteId(card);
    for (let i = 0; i < card.tags.length; i++) {
      const tag = card.tags[i];
      const pill = document.createElement("span");
      pill.className = "pill " + tagKind(tag);
      pill.appendChild(document.createTextNode(tag));
      if (fileId && !GTD.horizonOf(tag)) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "pill-remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", "Remove " + tag);
        remove.addEventListener("click", function () { removeTag(card.id, tag); });
        pill.appendChild(remove);
      }
      noteTags.appendChild(pill);
    }
  }

  function showNoteRead() {
    noteEditing = false;
    noteEditor.hidden = true;
    noteView.hidden = false;
    noteSave.hidden = true;
    noteCancel.hidden = true;
  }

  function noteDirty() {
    return !notePanel.hidden && noteEditing && noteEditor.value !== noteBody;
  }

  function hideNote() {
    noteToken += 1;
    notePanel.hidden = true;
    noteId = "";
    noteBody = "";
    noteResources = {};
    showNoteRead();
    noteEditBtn.hidden = true;
    tagForm.hidden = true;
    const open = stage.querySelectorAll(".card.is-open");
    for (let i = 0; i < open.length; i++) open[i].classList.remove("is-open");
  }

  function syncOpenNote() {
    if (notePanel.hidden || !noteId) return;
    const card = findCard(noteId);
    if (!card) {
      hideNote();
      return;
    }
    noteTitle.textContent = card.title;
    fillNoteTags(card);
  }

  function closeNote() {
    if (noteDirty()) {
      ask("Close this note without saving?", "Discard", hideNote);
      return;
    }
    hideNote();
  }

  function beginNoteEdit() {
    noteEditing = true;
    noteView.hidden = true;
    noteEditor.hidden = false;
    noteEditor.value = noteBody;
    noteEditBtn.hidden = true;
    noteSave.hidden = false;
    noteCancel.hidden = false;
    noteEditor.focus();
  }

  function cancelNoteEdit() {
    showNoteRead();
    noteEditBtn.hidden = false;
    paintNote(noteBody);
  }

  function saveNote() {
    const card = findCard(noteId);
    const id = bareNoteId(card);
    if (!id) return;
    const body = noteEditor.value;
    noteSave.disabled = true;
    fetch("/api/note", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: id, body: body }),
    }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    }).then(function (data) {
      if (data.encrypted) throw new Error("encrypted");
      noteBody = typeof data.body === "string" ? data.body : "";
      noteResources = readResources(data);
      showNoteRead();
      noteEditBtn.hidden = false;
      paintNote(noteBody);
      setStatus("Saved the note.");
    }).catch(function () {
      setStatus("Could not save that note.");
    }).then(function () {
      noteSave.disabled = false;
    });
  }

  function openNote(id) {
    const card = findCard(id);
    if (!card) return;
    clearTimeout(openTimer);
    noteId = id;
    noteToken += 1;
    const token = noteToken;
    notePanel.hidden = false;
    noteTitle.textContent = card.title;
    fillNoteTags(card);
    showNoteRead();
    noteEditBtn.hidden = true;
    noteView.replaceChildren();
    const marked = stage.querySelectorAll(".card.is-open");
    for (let i = 0; i < marked.length; i++) marked[i].classList.remove("is-open");
    const current = stage.querySelector('.card[data-id="' + id.replace(/"/g, "") + '"]');
    if (current) current.classList.add("is-open");
    const fileId = bareNoteId(card);
    tagForm.hidden = !fileId;
    if (fileId && !knownTags.length) loadKnownTags();
    if (!fileId) {
      const missing = document.createElement("p");
      missing.className = "note-empty";
      missing.textContent = "This card has no note file.";
      noteView.appendChild(missing);
      return;
    }
    const reading = document.createElement("p");
    reading.className = "note-empty";
    reading.textContent = "Reading the note…";
    noteView.appendChild(reading);
    fetch("/api/note?id=" + encodeURIComponent(fileId), { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    }).then(function (data) {
      if (token !== noteToken) return;
      if (data.title) noteTitle.textContent = data.title;
      if (data.encrypted) {
        noteBody = "";
        noteResources = {};
        noteView.replaceChildren();
        const locked = document.createElement("p");
        locked.className = "note-empty";
        locked.textContent = "This note is encrypted.";
        noteView.appendChild(locked);
        return;
      }
      noteBody = typeof data.body === "string" ? data.body : "";
      noteResources = readResources(data);
      noteEditBtn.hidden = false;
      paintNote(noteBody);
    }).catch(function () {
      if (token !== noteToken) return;
      noteEditBtn.hidden = true;
      noteView.replaceChildren();
      const failed = document.createElement("p");
      failed.className = "note-empty";
      failed.textContent = "Could not read that note.";
      noteView.appendChild(failed);
    });
  }

  function requestOpen(id) {
    if (!id) return;
    if (id === noteId && !notePanel.hidden && !noteEditing) return;
    if (noteDirty()) {
      ask("Close this note without saving?", "Discard", function () { openNote(id); });
      return;
    }
    openNote(id);
  }

  function onStageClick(event) {
    const button = event.target.closest("button[data-act]");
    if (!button) {
      const title = event.target.closest(".card-title");
      if (!title || event.target.closest("input") || skipOpenClick) return;
      const cardEl = title.closest(".card");
      if (!cardEl) return;
      const id = cardEl.dataset.id;
      clearTimeout(openTimer);
      openTimer = setTimeout(function () { requestOpen(id); }, 280);
      return;
    }
    const cardEl = button.closest(".card");
    if (!cardEl) return;
    const card = findCard(cardEl.dataset.id);
    if (!card) return;
    const act = button.dataset.act;
    if (act === "remove") {
      trashCard(card);
      return;
    }
    if (act === "delete") {
      deleteCard(card);
      return;
    }
    if (act === "restore" && card.list === "bin") {
      restoreCard(card);
      return;
    }
    const prevList = card.list;
    if (act === "done") card.list = "completed";
    else if (act === "cabinet") card.list = "cabinet";
    else {
      card.list = "pending";
      view = "board";
    }
    save();
    render();
    if (act === "done") setStatus("Moved “" + card.title + "” to Completed.");
    else if (act === "cabinet") setStatus("Moved “" + card.title + "” to Cabinet.");
    else {
      const columnId = GTD.columnForTags(card.tags);
      const columnEl = stage.querySelector('[data-column="' + columnId + '"]');
      if (columnEl) columnEl.scrollIntoView({ inline: "center", block: "nearest" });
      setStatus("Restored “" + card.title + "” to " + labelFor(columnId) + ".");
    }
    const listName = card.list === "completed" || card.list === "cabinet" ? card.list : "pending";
    persistMove(card, { list: listName }, function () {
      card.list = prevList;
      save();
      render();
    });
  }

  function labelFor(columnId) {
    const column = GTD.COLUMNS.find(function (item) { return item.id === columnId; });
    return column ? column.label : "Inbox";
  }

  function clearOver() {
    const marked = stage.querySelectorAll(".is-over");
    for (let i = 0; i < marked.length; i++) marked[i].classList.remove("is-over");
  }

  stage.addEventListener("click", onStageClick);
  stage.addEventListener("dblclick", function (event) {
    const title = event.target.closest(".card-title");
    if (!title) return;
    const cardEl = title.closest(".card");
    if (!cardEl) return;
    clearTimeout(openTimer);
    beginRename(cardEl.dataset.id, title);
  });
  stage.addEventListener("keydown", function (event) {
    if (event.key !== "Enter" || !event.target.classList.contains("card-title")) return;
    event.preventDefault();
    const cardEl = event.target.closest(".card");
    if (cardEl) requestOpen(cardEl.dataset.id);
  });
  stage.addEventListener("dragstart", function (event) {
    const cardEl = event.target.closest(".card");
    if (!cardEl || event.target.closest("button, input")) {
      event.preventDefault();
      return;
    }
    skipOpenClick = true;
    event.dataTransfer.setData("text/plain", cardEl.dataset.id);
    event.dataTransfer.effectAllowed = "move";
    cardEl.classList.add("is-dragging");
  });
  stage.addEventListener("dragend", function () {
    clearOver();
    setTimeout(function () { skipOpenClick = false; }, 0);
  });
  stage.addEventListener("dragover", function (event) {
    const column = event.target.closest(".column");
    if (!column) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    clearOver();
    column.classList.add("is-over");
  });
  stage.addEventListener("drop", function (event) {
    const column = event.target.closest(".column");
    if (!column) return;
    event.preventDefault();
    clearOver();
    const id = event.dataTransfer.getData("text/plain");
    if (id) moveToColumn(id, column.dataset.column);
  });

  addForm.addEventListener("submit", function (event) {
    event.preventDefault();
    const title = addTitle.value.trim().slice(0, 300);
    if (!title) return;
    const columnId = addColumn.value || "inbox";
    addTitle.value = "";
    setStatus("Adding “" + title + "” to the notes folder…");
    fetch("/api/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title, column: columnId }),
    }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    }).then(function (data) {
      if (!data || !data.id || !data.title) throw new Error("shape");
      cards.push({
        id: data.id,
        title: data.title,
        list: "pending",
        tags: Array.isArray(data.tags) ? data.tags : [],
        origin: "import",
      });
      save();
      view = "board";
      render();
      const columnEl = stage.querySelector('[data-column="' + columnId + '"]');
      if (columnEl) columnEl.scrollIntoView({ inline: "center", block: "nearest" });
      setStatus("Added “" + data.title + "” to " + labelFor(columnId) + ".");
    }).catch(function () {
      setStatus("Could not add that note to the notes folder.");
    });
  });

  document.getElementById("view-board").addEventListener("click", showBoard);
  document.getElementById("view-completed").addEventListener("click", showCompleted);
  document.getElementById("view-cabinet").addEventListener("click", showCabinet);
  document.getElementById("view-bin").addEventListener("click", showBin);
  document.getElementById("bin-restore-all").addEventListener("click", restoreAll);
  document.getElementById("bin-empty").addEventListener("click", emptyBin);
  noteClose.addEventListener("click", closeNote);
  tagForm.addEventListener("submit", function (event) {
    event.preventDefault();
    addTag(tagInput.value);
  });
  tagInput.addEventListener("input", syncTagDelete);
  tagDelete.addEventListener("click", function () { deleteTag(tagInput.value); });
  noteEditBtn.addEventListener("click", beginNoteEdit);
  noteCancel.addEventListener("click", cancelNoteEdit);
  noteSave.addEventListener("click", saveNote);
  noteEditor.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      saveNote();
    }
  });
  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    if (!confirmEl.hidden) {
      confirmEl.hidden = true;
      return;
    }
    if (!settingsPanel.hidden) {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (notePanel.hidden) return;
    if (event.target.classList && event.target.classList.contains("title-input")) return;
    event.preventDefault();
    closeNote();
  });
  function showSettingsError(text) {
    settingsError.textContent = text;
    settingsError.hidden = !text;
  }

  function closeSettings() {
    settingsPanel.hidden = true;
    settingsBtn.setAttribute("aria-expanded", "false");
  }

  function openSettings() {
    settingsPanel.hidden = false;
    settingsBtn.setAttribute("aria-expanded", "true");
    showSettingsError("");
    fetch("/api/settings", { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("status");
      return response.json();
    }).then(function (data) {
      if (!data || typeof data.folder !== "string") return;
      notesFolder = data.folder;
      settingsFolder.value = data.folder;
      settingsFolder.focus();
      settingsFolder.select();
    }).catch(function () {
      if (!settingsFolder.value && notesFolder) settingsFolder.value = notesFolder;
      settingsFolder.focus();
    });
  }

  function cleanFolderPath(value) {
    let text = String(value || "").trim();
    if (text.length >= 2 && (text.charAt(0) === '"' || text.charAt(0) === "'") && text.charAt(0) === text.charAt(text.length - 1)) {
      text = text.slice(1, -1).trim();
    }
    return text;
  }

  function reloadFromFolder() {
    cards = [];
    boardSource = "notes";
    view = "board";
    render();
    setStatus("Reading titles, notebooks, and tags…");
    openNotes().catch(function () {
      setStatus("Could not read the notes in that folder.");
    });
  }

  function applyFolder(path) {
    if (settingsBusy) return;
    const folder = cleanFolderPath(path);
    if (!folder) {
      showSettingsError("Enter the full path of the folder.");
      settingsFolder.focus();
      return;
    }
    settingsBusy = true;
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: folder }),
    }).then(function (response) {
      return response.json().then(function (data) {
        return { ok: response.ok, data: data || {} };
      }, function () {
        return { ok: response.ok, data: {} };
      });
    }).then(function (result) {
      settingsBusy = false;
      if (!result.ok) {
        showSettingsError(result.data.error === "folder" ? "That folder was not found." : "Could not use that folder.");
        return;
      }
      if (typeof result.data.folder === "string") {
        notesFolder = result.data.folder;
        settingsFolder.value = result.data.folder;
      }
      closeSettings();
      if (noteDirty()) {
        ask("Switch folders without saving this note?", "Discard", function () {
          hideNote();
          reloadFromFolder();
        });
        return;
      }
      hideNote();
      reloadFromFolder();
    }).catch(function () {
      settingsBusy = false;
      showSettingsError("Could not use that folder.");
    });
  }

  settingsBtn.addEventListener("click", function () {
    if (settingsPanel.hidden) openSettings();
    else closeSettings();
  });
  settingsPanel.addEventListener("submit", function (event) {
    event.preventDefault();
    applyFolder(settingsFolder.value);
  });

  for (let i = 0; i < GTD.COLUMNS.length; i++) {
    const option = document.createElement("option");
    option.value = GTD.COLUMNS[i].id;
    option.textContent = GTD.COLUMNS[i].label;
    if (GTD.COLUMNS[i].id === "inbox") option.selected = true;
    addColumn.appendChild(option);
  }

  async function openNotes() {
    const response = await fetch("/api/board", { cache: "no-store" });
    if (!response.ok) throw new Error("status");
    const data = await response.json();
    if (!data || !Array.isArray(data.entries)) throw new Error("shape");
    if (typeof data.folder === "string") notesFolder = data.folder;
    applyImport(GTD.importFromParts(data.entries), "notes");
  }

  cards = [];
  boardSource = "notes";
  render();
  setStatus("Reading titles, notebooks, and tags…");
  openNotes().catch(function () {
    cards = load();
    boardSource = persisted ? "saved" : "sample";
    render();
    setStatus(baseStatus());
  });
})();
