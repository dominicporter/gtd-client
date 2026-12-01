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
  const areaRow = document.getElementById("area-filters");
  const contextRow = document.getElementById("context-filters");
  const addForm = document.getElementById("add-form");
  const addTitle = document.getElementById("add-title");
  const addColumn = document.getElementById("add-column");
  const folderInput = document.getElementById("folder-input");

  let cards = [];
  let view = "board";
  let area = "";
  let context = "";
  let statusText = "";
  let persisted = false;
  let boardSource = "sample";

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
        return {
          id: card.id,
          title: card.title,
          list: card.list,
          tags: card.tags.slice(),
          origin: card.origin,
        };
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
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].list === "completed") completed += 1;
      else if (cards[i].list === "cabinet") cabinet += 1;
      else pending += 1;
    }
    return { pending: pending, completed: completed, cabinet: cabinet };
  }

  function baseStatus() {
    const n = counts();
    const source = boardSource === "joplin" ? "from Joplin" : boardSource === "folder" ? "from a notes folder" : persisted && boardSource !== "sample" ? "saved in this browser" : "sample board";
    const bits = [n.pending + " on the board", n.completed + " completed", n.cabinet + " in the cabinet", source];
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
    const actions = mode === "board"
      ? '<button type="button" data-act="done">Done</button><button type="button" data-act="cabinet">Cabinet</button><button type="button" data-act="remove">Remove</button>'
      : '<button type="button" data-act="restore">Restore</button><button type="button" data-act="remove">Remove</button>';
    return (
      '<article class="card" data-id="' + esc(card.id) + '"' + (mode === "board" ? ' draggable="true"' : "") + ' aria-label="' + esc(card.title) + '">' +
        '<h3 class="card-title">' + esc(card.title) + "</h3>" +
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
    for (let i = 0; i < filtered.length; i++) {
      if (filtered[i].list === "completed") completed += 1;
      else if (filtered[i].list === "cabinet") cabinet += 1;
    }
    const boardBtn = document.getElementById("view-board");
    const completedBtn = document.getElementById("view-completed");
    const cabinetBtn = document.getElementById("view-cabinet");
    boardBtn.className = view === "board" ? "is-active" : "";
    completedBtn.className = view === "completed" ? "is-active" : "";
    cabinetBtn.className = view === "cabinet" ? "is-active" : "";
    boardBtn.textContent = "Board";
    completedBtn.textContent = "Completed (" + completed + ")";
    cabinetBtn.textContent = "Cabinet (" + cabinet + ")";
    boardBtn.setAttribute("aria-selected", view === "board" ? "true" : "false");
    completedBtn.setAttribute("aria-selected", view === "completed" ? "true" : "false");
    cabinetBtn.setAttribute("aria-selected", view === "cabinet" ? "true" : "false");
    addForm.hidden = view !== "board";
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

  function renderList(listName, emptyText) {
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
      wrap.innerHTML = mine.map(function (card) { return cardHtml(card, "list"); }).join("");
    }
    stage.replaceChildren(wrap);
  }

  function render() {
    reconcileFilters();
    renderFilters();
    renderViews();
    if (view === "completed") renderList("completed", "Completed is empty.");
    else if (view === "cabinet") renderList("cabinet", "Cabinet is empty.");
    else renderBoard();
    statusEl.textContent = statusText || baseStatus();
  }

  function joplinId(card) {
    const id = String(card && card.id || "");
    return id.indexOf("joplin:") === 0 ? id.slice(7) : "";
  }

  function persistMove(card, body, undo) {
    if (!joplinId(card)) {
      undo();
      setStatus("That card is not in the Joplin folder.");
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
      setStatus("Could not write that change into Joplin.");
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

  function useSample() {
    cards = sampleCards();
    view = "board";
    area = "";
    context = "";
    boardSource = "sample";
    save();
    render();
    setStatus("Sample board loaded. Drag a card, or add one by title.");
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
      (boardSource === "joplin" ? "Joplin" : "Imported") + " · " + result.cards.length + " titles",
      stats.pending + " on the board",
      stats.completed + " completed",
      stats.cabinet + " in the cabinet",
    ];
    if (stats.skippedOtherNotebook) parts.push(stats.skippedOtherNotebook + " outside those notebooks");
    if (stats.skippedEncrypted) parts.push(stats.skippedEncrypted + " encrypted");
    parts.push("titles, notebooks, and tags only");
    setStatus(parts.join(" · "));
  }

  function readWindow(file, start, end) {
    return file.slice(start, end).text();
  }

  async function readParts(file) {
    const path = file.webkitRelativePath || file.name;
    const size = file.size || 0;
    const headEnd = Math.min(size, 4096);
    const tailStart = Math.max(0, size - 16384);
    const head = await readWindow(file, 0, headEnd);
    const tail = tailStart === 0 ? head : await readWindow(file, tailStart, size);
    return { path: path, head: head, tail: tail };
  }

  async function onFolder(fileList) {
    setStatus("Reading titles, notebooks, and tags…");
    const parts = [];
    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      const path = file.webkitRelativePath || file.name;
      if (!/\.(md|markdown)$/i.test(file.name)) continue;
      if (file.size > 8000000) continue;
      parts.push(await readParts(file));
    }
    const result = GTD.importFromParts(parts);
    parts.length = 0;
    if (!result.cards.length) {
      setStatus("No Action Pending, Completed, or Cabinet titles found. The board was left as it is.");
      return;
    }
    ask(
      "Replace this board with " + result.cards.length + " titles from that folder?",
      "Replace board",
      function () { applyImport(result); }
    );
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

  function onStageClick(event) {
    const button = event.target.closest("button[data-act]");
    if (!button) return;
    const cardEl = button.closest(".card");
    if (!cardEl) return;
    const card = findCard(cardEl.dataset.id);
    if (!card) return;
    const act = button.dataset.act;
    if (act === "remove") {
      cards = cards.filter(function (item) { return item.id !== card.id; });
      save();
      render();
      setStatus("Removed “" + card.title + "” from this board.");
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
    beginRename(cardEl.dataset.id, title);
  });
  stage.addEventListener("dragstart", function (event) {
    const cardEl = event.target.closest(".card");
    if (!cardEl || event.target.closest("button, input")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData("text/plain", cardEl.dataset.id);
    event.dataTransfer.effectAllowed = "move";
    cardEl.classList.add("is-dragging");
  });
  stage.addEventListener("dragend", function () { clearOver(); });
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
    setStatus("Adding “" + title + "” to Joplin…");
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
      setStatus("Could not add that note to Joplin.");
    });
  });

  document.getElementById("view-board").addEventListener("click", showBoard);
  document.getElementById("view-completed").addEventListener("click", showCompleted);
  document.getElementById("view-cabinet").addEventListener("click", showCabinet);
  document.getElementById("sample-btn").addEventListener("click", function () {
    ask("Replace this board with the built-in sample titles?", "Load sample", useSample);
  });
  document.getElementById("open-btn").addEventListener("click", function () { folderInput.click(); });
  folderInput.addEventListener("change", function () {
    const files = Array.from(folderInput.files || []);
    folderInput.value = "";
    if (!files.length) return;
    onFolder(files).catch(function () {
      setStatus("Could not read that folder. The board was left as it is.");
    });
  });

  for (let i = 0; i < GTD.COLUMNS.length; i++) {
    const option = document.createElement("option");
    option.value = GTD.COLUMNS[i].id;
    option.textContent = GTD.COLUMNS[i].label;
    if (GTD.COLUMNS[i].id === "inbox") option.selected = true;
    addColumn.appendChild(option);
  }

  async function openJoplin() {
    const response = await fetch("/api/board", { cache: "no-store" });
    if (!response.ok) throw new Error("status");
    const data = await response.json();
    if (!data || !Array.isArray(data.entries)) throw new Error("shape");
    const result = GTD.importFromParts(data.entries);
    if (!result.cards.length) throw new Error("empty");
    applyImport(result, "joplin");
  }

  cards = [];
  boardSource = "joplin";
  render();
  setStatus("Reading Joplin titles, notebooks, and tags…");
  openJoplin().catch(function () {
    cards = load();
    boardSource = persisted ? "saved" : "sample";
    render();
    setStatus(baseStatus());
  });
})();
