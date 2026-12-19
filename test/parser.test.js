const assert = require("assert");
const fs = require("fs");
const path = require("path");
const GTD = require("../parser.js");

const SECRET = "SECRET_BODY_MARKER";
let passed = 0;

function check(name, fn) {
  fn();
  passed += 1;
  console.log("ok", name);
}

function cardKeys(card) {
  return Object.keys(card).sort().join(",");
}

function joplinNote(title, body, id, parentId, extra) {
  return [title, "", body, "", "id: " + id, "parent_id: " + parentId, extra || "", "type_: 1"].filter(function (line) {
    return line !== "";
  }).join("\n").replace(extra ? "" : "\n\n", "\n");
}

function itemFile(title, lines) {
  const props = lines.join("\n");
  return title ? title + "\n\n" + props : props;
}

check("a colon in a Joplin title stays the title", function () {
  const note = [
    "Meeting: Monday",
    "",
    "SECRET_BODY_MARKER",
    "",
    "id: abcdabcdabcdabcdabcdabcdabcdabcd",
    "parent_id: 11111111111111111111111111111111",
    "type_: 1",
  ].join("\n");
  const folder = ["Action Pending", "", "id: 11111111111111111111111111111111", "parent_id: ", "type_: 2"].join("\n");
  const result = GTD.importFromParts([
    { path: "11111111111111111111111111111111.md", head: folder, tail: folder },
    { path: "abcdabcdabcdabcdabcdabcdabcdabcd.md", head: note.slice(0, 64), tail: note.slice(-180) },
  ]);
  assert.strictEqual(result.cards.length, 1);
  assert.strictEqual(result.cards[0].title, "Meeting: Monday");
  assert.ok(!JSON.stringify(result).includes("SECRET_BODY_MARKER"));
});

check("column order", function () {
  assert.deepStrictEqual(GTD.COLUMNS.map(function (col) { return col.label; }), [
    "Daily", "Weekly", "Inbox", "1 Now", "2 Next", "3 Soon", "4 Later", "5 Someday", "6 Waiting",
  ]);
});

check("horizon tags and close variants", function () {
  assert.strictEqual(GTD.columnForTags(["!Daily"]), "daily");
  assert.strictEqual(GTD.columnForTags(["!daily"]), "daily");
  assert.strictEqual(GTD.columnForTags(["!Weekly", "Work"]), "weekly");
  assert.strictEqual(GTD.columnForTags(["1-now"]), "now");
  assert.strictEqual(GTD.columnForTags(["1 now"]), "now");
  assert.strictEqual(GTD.columnForTags(["2-next"]), "next");
  assert.strictEqual(GTD.columnForTags(["3-Soon"]), "soon");
  assert.strictEqual(GTD.columnForTags(["4-Later"]), "later");
  assert.strictEqual(GTD.columnForTags(["5-Someday"]), "someday");
  assert.strictEqual(GTD.columnForTags(["6-Waiting"]), "waiting");
  assert.strictEqual(GTD.columnForTags(["Work", "@Home"]), "inbox");
  assert.strictEqual(GTD.columnForTags(["!Daily", "1-now"]), "daily");
});

check("moving a card replaces the horizon tag", function () {
  assert.deepStrictEqual(GTD.withHorizon(["!Daily", "Work", "@Home"], "now"), ["Work", "@Home", "1-now"]);
  assert.deepStrictEqual(GTD.withHorizon(["Work", "1-now"], "inbox"), ["Work"]);
  assert.deepStrictEqual(GTD.withHorizon(["3-Soon", "Flats"], "waiting"), ["Flats", "6-Waiting"]);
});

check("notebook names", function () {
  assert.strictEqual(GTD.notebookKind("Action Pending"), "pending");
  assert.strictEqual(GTD.notebookKind("actions pending"), "pending");
  assert.strictEqual(GTD.notebookKind("action-pending"), "pending");
  assert.strictEqual(GTD.notebookKind("Completed"), "completed");
  assert.strictEqual(GTD.notebookKind("done"), "completed");
  assert.strictEqual(GTD.notebookKind("Cabinet"), "cabinet");
  assert.strictEqual(GTD.notebookKind("Archive"), null);
  assert.strictEqual(GTD.notebookKind("Scratch"), null);
});

check("joplin sync keeps title tags and notebook, drops the body", function () {
  const body = "Line about the work.\n" + SECRET + "\n# A heading inside the note\n";
  const note = [
    "Finish the budget spreadsheet",
    "",
    body.trim(),
    "",
    "id: abcdefabcdefabcdefabcdefabcdefab",
    "parent_id: 22222222222222222222222222222222",
    "deleted_time: 0",
    "type_: 1",
  ].join("\n");
  const folder = itemFile("Action Pending", [
    "id: 11111111111111111111111111111111",
    "parent_id: ",
    "type_: 2",
  ]);
  const child = itemFile("Reference", [
    "id: 22222222222222222222222222222222",
    "parent_id: 11111111111111111111111111111111",
    "type_: 2",
  ]);
  const other = itemFile("Scratch", [
    "id: 33333333333333333333333333333333",
    "parent_id: ",
    "type_: 2",
  ]);
  const completed = itemFile("Completed", [
    "id: 44444444444444444444444444444444",
    "parent_id: ",
    "type_: 2",
  ]);
  const cabinet = itemFile("cabinet", [
    "id: 55555555555555555555555555555555",
    "parent_id: ",
    "type_: 2",
  ]);
  const tagDaily = itemFile("!Daily", ["id: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "type_: 5"]);
  const tagWork = itemFile("Work", ["id: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "type_: 5"]);
  const tagHome = itemFile("@Home", ["id: cccccccccccccccccccccccccccccccc", "type_: 5"]);
  const link1 = itemFile("", [
    "id: dddddddddddddddddddddddddddddddd",
    "note_id: abcdefabcdefabcdefabcdefabcdefab",
    "tag_id: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "type_: 6",
  ]);
  const link2 = itemFile("", [
    "id: eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    "note_id: abcdefabcdefabcdefabcdefabcdefab",
    "tag_id: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "type_: 6",
  ]);
  const link3 = itemFile("", [
    "id: ffffffffffffffffffffffffffffffff",
    "note_id: abcdefabcdefabcdefabcdefabcdefab",
    "tag_id: cccccccccccccccccccccccccccccccc",
    "type_: 6",
  ]);
  const doneNote = [
    "Submitted the form",
    "",
    SECRET,
    "",
    "id: 99999999999999999999999999999999",
    "parent_id: 44444444444444444444444444444444",
    "type_: 1",
  ].join("\n");
  const stored = [
    "Old warranty note",
    "",
    SECRET,
    "",
    "id: 88888888888888888888888888888888",
    "parent_id: 55555555555555555555555555555555",
    "type_: 1",
  ].join("\n");
  const ignored = [
    "Not on the board",
    "",
    SECRET,
    "",
    "id: 77777777777777777777777777777777",
    "parent_id: 33333333333333333333333333333333",
    "type_: 1",
  ].join("\n");
  const deleted = [
    "Deleted action",
    "",
    SECRET,
    "",
    "id: 66666666666666666666666666666666",
    "parent_id: 11111111111111111111111111111111",
    "deleted_time: 1700000000000",
    "type_: 1",
  ].join("\n");
  const encrypted = [
    "id: 12121212121212121212121212121212",
    "parent_id: 11111111111111111111111111111111",
    "encryption_cipher_text: " + SECRET,
    "encryption_applied: 1",
    "type_: 1",
  ].join("\n");

  function entry(name, text) {
    return { path: name, head: text.slice(0, 80), tail: text.slice(-400) };
  }

  const result = GTD.importFromParts([
    entry("11111111111111111111111111111111.md", folder),
    entry("22222222222222222222222222222222.md", child),
    entry("33333333333333333333333333333333.md", other),
    entry("44444444444444444444444444444444.md", completed),
    entry("55555555555555555555555555555555.md", cabinet),
    entry("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md", tagDaily),
    entry("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.md", tagWork),
    entry("cccccccccccccccccccccccccccccccc.md", tagHome),
    entry("dddddddddddddddddddddddddddddddd.md", link1),
    entry("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.md", link2),
    entry("ffffffffffffffffffffffffffffffff.md", link3),
    entry("abcdefabcdefabcdefabcdefabcdefab.md", note),
    entry("99999999999999999999999999999999.md", doneNote),
    entry("88888888888888888888888888888888.md", stored),
    entry("77777777777777777777777777777777.md", ignored),
    entry("66666666666666666666666666666666.md", deleted),
    entry("12121212121212121212121212121212.md", encrypted),
  ]);

  const dumped = JSON.stringify(result);
  assert.ok(!dumped.includes(SECRET), dumped);
  assert.strictEqual(result.stats.mode, "joplin");
  assert.strictEqual(result.stats.skippedOtherNotebook, 1);
  assert.strictEqual(result.stats.skippedDeleted, 0);
  assert.strictEqual(result.stats.skippedEncrypted, 1);
  assert.strictEqual(result.cards.length, 4);
  assert.ok(result.cards.some(function (card) { return card.list === "bin" && card.title === "Deleted action"; }));
  const pending = result.cards.find(function (card) { return card.list === "pending"; });
  assert.strictEqual(pending.title, "Finish the budget spreadsheet");
  assert.deepStrictEqual(pending.tags.sort(), ["!Daily", "@Home", "Work"].sort());
  assert.strictEqual(GTD.columnForTags(pending.tags), "daily");
  assert.ok(result.cards.some(function (card) { return card.list === "completed" && card.title === "Submitted the form"; }));
  assert.ok(result.cards.some(function (card) { return card.list === "cabinet" && card.title === "Old warranty note"; }));
  result.cards.forEach(function (card) {
    assert.strictEqual(cardKeys(card), "id,list,origin,tags,title");
  });
});

check("folder markdown uses the heading or the filename", function () {
  const withHeading = [
    "---",
    "tags: !Daily, Work, @Home",
    "note: " + SECRET,
    "---",
    "# Review today's calendar",
    "",
    SECRET,
    "tags: should-not-count",
  ].join("\n");
  const byName = [
    "---",
    "tags:",
    "  - \"!Weekly\"",
    "  - Personal",
    "---",
    SECRET,
  ].join("\n");
  const bracketed = [
    "---",
    "tags: [\"3-Soon\", \"Flats\", \"@Town\"]",
    "---",
  ].join("\n");
  const result = GTD.importFromParts([
    { path: "sample-notes/Action Pending/Review today's calendar.md", head: withHeading, tail: withHeading },
    { path: "Action Pending/nested/Plan the week ahead.md", head: byName, tail: byName },
    { path: "action-pending/Renew a library card.md", head: bracketed, tail: bracketed },
    { path: "Completed/Submitted the form.md", head: "# Submitted the form\n\n" + SECRET, tail: "" },
    { path: "Cabinet/Old warranty note.md", head: "# Old warranty note\n", tail: "" },
    { path: "Scratch/Not on the board.md", head: "# Not on the board\n" + SECRET, tail: "" },
    { path: ".resource/skip.md", head: "# Skip\n", tail: "" },
  ]);
  const dumped = JSON.stringify(result);
  assert.ok(!dumped.includes(SECRET), dumped);
  assert.ok(!dumped.includes("should-not-count"), dumped);
  assert.strictEqual(result.stats.mode, "folder");
  assert.strictEqual(result.stats.skippedOtherNotebook, 1);
  const daily = result.cards.find(function (card) { return card.title === "Review today's calendar"; });
  assert.ok(daily);
  assert.deepStrictEqual(daily.tags, ["!Daily", "Work", "@Home"]);
  const weekly = result.cards.find(function (card) { return card.title === "Plan the week ahead"; });
  assert.deepStrictEqual(weekly.tags, ["!Weekly", "Personal"]);
  assert.strictEqual(weekly.list, "pending");
  const soon = result.cards.find(function (card) { return card.title === "Renew a library card"; });
  assert.deepStrictEqual(soon.tags, ["3-Soon", "Flats", "@Town"]);
  assert.strictEqual(GTD.columnForTags(soon.tags), "soon");
  assert.ok(result.cards.some(function (card) { return card.list === "completed"; }));
  assert.ok(result.cards.some(function (card) { return card.list === "cabinet"; }));
});

check("sanitize drops anything except title notebook list and tags", function () {
  const card = GTD.sanitizeCard({
    id: "local-1",
    title: "  Call to book a checkup  ",
    list: "pending",
    tags: ["Personal", "@Town", ""],
    origin: "local",
    body: SECRET,
  });
  assert.strictEqual(cardKeys(card), "id,list,origin,tags,title");
  assert.strictEqual(card.title, "Call to book a checkup");
  assert.ok(!JSON.stringify(card).includes(SECRET));
});

check("sample-notes folder imports without note text", function () {
  const root = path.join(__dirname, "..", "sample-notes");
  const entries = [];
  function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (/\.md$/i.test(name)) {
        const text = fs.readFileSync(full, "utf8");
        assert.ok(!text.includes(SECRET));
        assert.ok(!/\n\n\S/.test(text.replace(/^---[\s\S]*?---\n?/, "").trim()), rel + " has a body");
        entries.push({ path: "sample-notes/" + rel, head: text, tail: text });
      }
    }
  }
  walk(root);
  const result = GTD.importFromParts(entries);
  assert.strictEqual(result.stats.mode, "folder");
  assert.ok(result.stats.pending >= 9);
  assert.strictEqual(result.stats.completed, 1);
  assert.strictEqual(result.stats.cabinet, 1);
  assert.strictEqual(result.stats.skippedOtherNotebook, 1);
  const titles = result.cards.map(function (card) { return card.title; });
  assert.ok(titles.includes("Review today's calendar"));
  assert.ok(titles.includes("Back up last month's photos"));
  assert.ok(!titles.includes("Not on the board"));
});

console.log(passed + " tests passed");
