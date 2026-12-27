import assert from "node:assert/strict";
import { test } from "node:test";
import { migrationFlags, printOf, readAsks, type AskRule } from "../src/asks.ts";
import { ASKS, no, rig, yes } from "./rulings-rig.ts";

test("a change is held for what it does and not for the name of its file", async (t) => {
  const r = rig(t, { "s/a": () => "login", "s/b": () => "plain" }, yes);
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.state("s/b")], ["held", "landed"]);
  assert.match(r.lines[0], /s\/a is finished and held[\s\S]*a: changes the sign-in path \(access\)[\s\S]*clear_change/);
  assert.throws(() => r.queue.release("s/a", "orchestrator"), /[Tt]he owner's own approval: a: changes the sign-in path/);
  // The orchestrator has its say first. Only when it leaves the change lying is it a card as it stands.
  assert.deepEqual(r.needs(), []);
  r.later();
  assert.match(r.needs()[0].why, /because of a \(changes the sign-in path\)/);
});

test("the orchestrator lets a change go only when a second reader agrees, and never one that deletes", async (t) => {
  let says: () => object = no;
  const r = rig(t, { "s/a": () => "login", "s/b": () => "DELETE" }, () => says());
  await r.runner.untilIdle();
  assert.throws(() => r.rulings.clear("s/b", "it deletes only what is old and unused"), /only [Tt]he owner can settle this: b: adds 1 line with DELETE/);
  assert.throws(() => r.rulings.clear("s/a", "fine"), /say why/);
  r.rulings.clear("s/a", "it refuses a sign-in it let through before");
  assert.throws(() => r.rulings.clear("s/a", "it refuses a sign-in it let through before"), /a second reader is on/);
  await r.runner.untilIdle();
  assert.equal(r.state("s/a"), "held");
  assert.match(r.lines.at(-1)!, /does not agree[\s\S]*lets a new group in[\s\S]*ask_owner/);
  assert.match(r.asked[0], /it refuses a sign-in it let through before[\s\S]*\+login/, "it sees the change itself");
  says = yes;
  r.rulings.clear("s/a", "it refuses a sign-in it let through before");
  await r.runner.untilIdle();
  assert.deepEqual([r.state("s/a"), r.state("s/b")], ["landed", "held"]);
  assert.deepEqual({ ...r.store.one("select by, part from yeses")! }, { by: "orchestrator", part: "access" });
});

test("changes held under the old rule are read once, and those that do nothing of the owner's go on", async (t) => {
  const r = rig(t, { "s/a": () => "login", "s/b": () => "plain", "s/c": () => "plain" }, yes);
  r.queue.pause("not yet");
  await r.runner.untilIdle();
  r.store.run("update commits set asks = null, print = null");
  r.store.run("update cars set state = 'held', note = 'This change touches something you asked to approve first: x' where task != 's/c'");
  r.store.run("update cars set state = 'held', note = 'waits for the other one' where task = 's/c'");
  await r.rulings.refresh();
  assert.deepEqual([r.state("s/a"), r.state("s/b"), r.state("s/c")], ["held", "queued", "held"], "one held by hand stays");
  // A later rule reads them again: what the rule itself held goes when it holds it no more, and what a hand held stays.
  r.store.set("asks.rule", "an older one");
  r.store.run("update commits set asks = ? where task = 's/a'", JSON.stringify([{ part: "data", path: "a", why: "a word in a comment", clear: false }]));
  r.store.run("update cars set note = 'a: a word in a comment', state = 'held' where task = 's/a'");
  await r.rulings.refresh();
  assert.deepEqual([r.state("s/a"), r.store.one("select note from cars where task = 's/a'")!.note, r.state("s/c")], ["held", "a: changes the sign-in path", "held"]);
  const { lines } = r;
  await r.runner.untilIdle();
  assert.match(lines[lines.length - 2], /went in line by themselves: s\/b\.[\s\S]*still held:\ns\/a\n- a: changes the sign-in path/);
});

test("a rule that cannot be read holds the change, and a class nobody named is the owner's", () => {
  const rule = { ...ASKS, mirrors: [] } as AskRule, ran = (code: number | null, stdout = "") => ({ code, stdout, out: stdout });
  assert.deepEqual(readAsks(ran(0, "no ask: 2 files"), rule), []);
  // A word in a comment holds nothing where the statements themselves are read, and a file that is only named can be cleared.
  const real = { ...rule, classes: { "deletes-data": { part: "data", clear: false, named: true } }, mirrors: ["schema.sql"] } as AskRule;
  assert.deepEqual(readAsks(ran(1, "ask: deletes-data db/7.sql — adds 1 line(s) with DROP TABLE\nask: deletes-data schema.sql — adds 1 line(s) with DROP TABLE\nask: deletes-data a.js — adds 1 line(s) with DELETE\nask: deletes-data b.js — changes a file that decides what goes"), real).map((f) => [f.path, f.clear]), [["a.js", false], ["b.js", true]]);
  assert.deepEqual(readAsks(ran(2), rule).map((f) => [f.part, f.clear]), [["unknown", true]]);
  assert.equal(readAsks(ran(1), rule)[0].part, "unknown");
  assert.equal(readAsks(ran(0, "ask: auth a.js — x"), rule).length, 1);
  assert.deepEqual(readAsks(ran(1, "ask: outbound m.js — sends\nask: odd a b.js — new"), rule), [{ part: "unknown", clear: false, path: "a b.js", why: "new" }]);
});

test("a new empty table is nobody's question, what cannot change a row is judged, and all else in a migration is the owner's", () => {
  const file = (sql: string, head = "--- /dev/null") => [{ path: "db/1.sql", added: 1, removed: 0, patch: `diff --git a/db/1.sql b/db/1.sql\n${head}\n+++ b/db/1.sql\n@@ -0,0 +1 @@\n${sql.split("\n").map((l) => `+${l}`).join("\n")}` }];
  const flags = (sql: string, head?: string) => migrationFlags(file(sql, head), ["db/**"]).map((f) => f.clear);
  for (const free of ["-- undone by DROP TABLE x;\nCREATE TABLE IF NOT EXISTS a (\n  id text DEFAULT 'x;y'\n);\nCREATE UNIQUE INDEX i ON a (id);", "/* UPDATE a SET b = 1; */ CREATE TABLE a (id)", "-- nothing", "CREATE TABLE a (id text, b text GENERATED ALWAYS AS (id || 'x'));"]) assert.deepEqual(flags(free), [], free);
  for (const judged of ["ALTER TABLE a ADD COLUMN b text DEFAULT 'x';", "INSERT INTO a (id) VALUES (1);", "INSERT INTO a (id) VALUES (1) ON CONFLICT DO NOTHING;", "CREATE VIEW v AS SELECT 1;", "PRAGMA defer_foreign_keys = true;"]) assert.deepEqual(flags(judged), [true], judged);
  for (const ownersOwn of [
    "UPDATE a SET b = 1;", "DELETE FROM a;", "DROP TABLE a;", "DROP INDEX i;", "REPLACE INTO a VALUES (1);", "INSERT OR REPLACE INTO a VALUES (1);", "insert or ignore into a values (1);",
    "INSERT INTO a (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET b = 2;", "INSERT INTO a SELECT 1 WHERE true ON CONFLICT (id)\nDO\n  UPDATE SET b = 2;", "INSERT INTO a VALUES (1) ON CONFLICT DO /* x */ UPDATE SET b = 2;",
    "ALTER TABLE a RENAME TO b;", "ALTER TABLE a DROP COLUMN b;", "ALTER TABLE a RENAME COLUMN b TO c;", "WITH x AS (SELECT 1) UPDATE a SET b = 1;", "CREATE TABLE b AS SELECT * FROM a;", "CREATE TABLE IF NOT EXISTS \"b c\" AS SELECT * FROM a;", "CREATE TABLE b AS WITH x AS (SELECT 1) SELECT * FROM x;", "PRAGMA writable_schema = 1;", "VACUUM;",
  ]) assert.deepEqual(flags(ownersOwn), [false], ownersOwn);
  assert.ok(flags("CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE a SET b = 1; END;").includes(false) && flags("CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; END;").includes(false), "a trigger writes later, when nobody asks");
  // Nothing hides behind a mark that stands in quotes.
  for (const hidden of ["INSERT INTO a VALUES ('--'); UPDATE a SET b = 1;", "INSERT INTO a VALUES ('/*'); DELETE FROM a; INSERT INTO a VALUES ('*/');", "INSERT INTO a VALUES ('it''s --'); DROP TABLE a;", 'INSERT INTO "a--" VALUES (1); UPDATE a SET b = 1;']) assert.ok(flags(hidden).includes(false), hidden);
  assert.deepEqual(flags("CREATE TABLE a (id text DEFAULT 'x);"), [false], "a quote that never closes cannot be read");
  assert.deepEqual(flags("CREATE TABLE a (id);", "--- a/db/1.sql"), [false], "one that was there already may have run");
  assert.deepEqual(migrationFlags([{ path: "db/1.sql", added: 0, removed: 0, patch: "diff --git a/db/1.sql b/db/1.sql\nnew file mode 100644\n--- /dev/null\n+++ b/db/1.sql\nBinary files differ" }], ["db/**"]).map((f) => f.clear), [false]);
});

test("a change keeps its id on a newer main, and gets another when a line in it changes", () => {
  const diff = (at: string, line: string) => [{ path: "a", added: 1, removed: 0, patch: `diff --git a/a b/a\nindex 1..2\n--- a/a\n+++ b/a\n@@ ${at} @@\n around\n+${line}` }];
  assert.equal(printOf(diff("-1 +1", "x")), printOf(diff("-9 +9", "x")));
  assert.notEqual(printOf(diff("-1 +1", "x")), printOf(diff("-1 +1", "y")));
});
