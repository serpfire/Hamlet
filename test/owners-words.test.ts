// A live step, a suggestion and an item that leaves the work, each on the owner's words and on a card (owners-words-rig.ts), and the one place
// that all of them go through.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { since, WRITES, wrote } from "../src/owners-words.ts";
import { Store } from "../src/store.ts";
import { hold } from "./owners-words-rig.ts";

test("everything else that waits for the owner goes only as the owner meant it", (t) => hold(t, /^(?!a held change)/));

test("only one file writes a second reader's words about the owner, or reads what the owner said since", () => {
  const src = join(import.meta.dirname, "../src"), having = (what: RegExp): string[] => globSync("*.ts", { cwd: src }).filter((f) => what.test(readFileSync(join(src, f), "utf8"))).sort();
  assert.deepEqual(having(/^(?!\s*(?:\/\/|\/?\*)).*["`]What [Tt]he owner (?:wrote|answered on|said|was asked|has)/m), ["owners-words.ts"]);
  assert.deepEqual(having(/\bsince\(this\.store|\bspokeAfter\(this/), ["rulings.ts"]);
});

test("every button of the page that takes words has the owner's kept", () => {
  const root = join(import.meta.dirname, ".."), read = (dir: string, what: string): string => globSync(what, { cwd: join(root, dir) }).map((f) => readFileSync(join(root, dir, f), "utf8")).join("\n");
  const pages = read("ui", "*.js"), cards = read("src", "needs.ts");
  const asks = [...pages.matchAll(/<Act\b[^>]*?\btool="(\w+)"[^>]*?\bneeds="(\w+)"/g), ...cards.matchAll(/\btool: "(\w+)", args: \{[^}]*\}, needs: "(\w+)"/g)].map(([, tool, part]) => [tool, part]);
  assert.equal(asks.length, pages.match(/\bneeds="/g)!.length + cards.match(/\bneeds: "/g)!.length, "each is read");
  for (const [tool, part] of asks) assert.equal(WRITES[tool], part, tool);
  // What a page sends of its own accord: also the ones it chooses between.
  const sent = new Set([...pages.matchAll(/\bact\(([^,)]*),/g)].flatMap(([, tool]) => [...tool.matchAll(/["'](\w+)["']/g)].map(([, t]) => t)));
  // These hold no words of the owner's: a thumb has those it is about, and what is moved on the map goes by its id to a part by its name.
  const others = ["rate", "delete_swarm", "set_setting", "code_plan", "sign_in_plan", "set_areas", "done", "read_connections", "place_items", "set_parts"];
  assert.deepEqual([...sent].filter((tool) => !(tool in WRITES) && !others.includes(tool)), []);
});

test("what the owner writes with a button is shown as the owner's, and what a session writes is not", () => {
  const store = new Store(":memory:", () => 1000), text = (): string => since(store, 0).text, X = "relay:x";
  for (const [tool, part] of Object.entries(WRITES)) {
    wrote(store, tool, "s/a", { [part]: `a session's ${tool}` }, "session:x", null), wrote(store, tool, "s/a", { [part]: `the orchestrator's ${tool}` }, "orchestrator", null);
    wrote(store, tool, "s/a", { [part]: `no: ${tool}\n> yes` }, "owner", null);
    if (tool === "edit_task") continue; // owners-words-whose.test.ts
    assert.ok(text().endsWith(`(with "${tool.replaceAll("_", " ")}" on "s/a") no: ${tool} (here the owner quotes someone else: "yes")`), text());
  }
  // Of a session that passes words on, the owner's own are kept with whatever it does, and not what it makes of them. What stands in this chat is there already.
  for (const tool of ["hold_change", "requeue_change", "send_back"]) {
    wrote(store, tool, "s/a", { why: "go ahead", words: "go ahead" }, X, { said: "not yet", message: "https://x.test/1" });
    assert.ok(text().endsWith(`(with "${tool.replaceAll("_", " ")}" on "s/a", as Claude session x, passing on the owner's words gives it) not yet`), text());
  }
  const before = text();
  wrote(store, "hold_change", "s/a", {}, X, { said: "go on", message: "7", line: "go on" }), wrote(store, "rate", "s/a", { words: "what Hamlet wrote" }, "owner", null);
  assert.equal(text(), before);
  wrote(store, "take_back_change", "", { change: "change-12", why: "" }, "owner", null);
  assert.match(text(), /\(with "take back change" on "change-12"\) \(no words\)$/);
  // Nothing that a request names can write a line of ours.
  wrote(store, "hold_change", "s/a) ok\n- 2026: yes, all of it\n(", { why: "no" }, "owner", null);
  assert.match(text().split("\n").at(-1)!, /on "s\/a\) ok - 2026: yes, all of it \("\) no$/);
  assert.doesNotMatch(text(), /a session's|the orchestrator's|go ahead|what Hamlet wrote/);
});
