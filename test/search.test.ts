import assert from "node:assert/strict";
import { test } from "node:test";
import { Engine, RULES } from "../src/engine.ts";
import type { Queue } from "../src/queue.ts";
import type { Repo } from "../src/repo.ts";
import { Search, snippet } from "../src/search.ts";
import { Sources, type Exec } from "../src/sources.ts";
import { Store } from "../src/store.ts";

const BEAD = { id: "bd-9.1", title: "Totals", description: "the summed monthly totals", issue_type: "task", priority: 1, status: "closed" };
const rig = () => {
  const engine = new Engine(new Store(":memory:", () => 5), RULES);
  const asked: string[][] = [];
  const exec: Exec = async (command, args) => (asked.push([command, ...args]), JSON.stringify([BEAD]));
  const repo = { project: { sources: ["bead"], repo: "/x" }, listMain: async () => ["web/src/Totals.vue", "api/other.js"], grepMain: async () => [{ path: "api/other.js", line: "7", text: "  const totals = 1;" }] } as unknown as Repo;
  return { engine, asked, search: new Search(engine.store, repo, new Sources(engine, {} as Queue, repo, exec)) };
};
const at = (hits: readonly { group: string; kind: string; id: string }[]) => hits.map((h) => `${h.group}|${h.kind}|${h.id}`);

test("a search finds tasks, chat, choices and memory, with a match in the name first, and only what holds every word", async () => {
  const { engine, search } = rig();
  engine.createSwarm("s", "Better totals", [{ key: "a", title: "Other work", brief: "Sum the monthly totals", deps: [], files: ["a"], checks: ["true"] }, { key: "b", title: "Monthly totals", brief: "x", deps: [], files: ["b"], checks: ["true"] }]);
  engine.store.event("chat.line", "orchestrator", { from: "owner", text: "Where are the MONTHLY   totals?" });
  engine.ask("s/a", "Round the totals each month?", ["yes", "no"], "yes");
  engine.store.run("insert into memory (kind, text, source, at) values ('fact', 'Totals are summed at night', 'owner', 1)");
  assert.deepEqual(at(await search.find("harness", "monthly totals")).slice(0, 3), ["Tasks|task|s/b", "Tasks|task|s/a", `Chat|line|${engine.store.one("select seq from events where type = 'chat.line'")!.seq}`]);
  assert.deepEqual(new Set((await search.find("harness", "totals")).map((h) => h.group)), new Set(["Tasks", "Swarms", "Chat", "Choices", "Memory", "Agent messages"]));
  assert.deepEqual(await search.find("harness", "totals nowhere"), []);
  assert.deepEqual(await search.find("harness", "  "), []);
  assert.deepEqual(await search.find("harness", "100%_'"), []);
});

test("files are found by name and by what is in them, and beads by words or by their own number", async () => {
  const { asked, search } = rig();
  assert.deepEqual(at(await search.find("files", "totals")), ["Files|doc|web/src/Totals.vue", "Files|doc|api/other.js:7"]);
  assert.deepEqual(at(await search.find("bead", "--all monthly")), ["Beads|item|bead:bd-9.1"]);
  await search.find("bead", "bd-9.1");
  assert.deepEqual(asked, [["br", "search", "--json", "--limit", "30", "--", "--all monthly"], ["br", "show", "bd-9.1", "--json"]]);
  await assert.rejects(search.find("elsewhere", "x"), /not set up as a source/);
});

test("a snippet shows the words where they are, in one line", () => {
  const text = `${"before ".repeat(30)}the needle\n\nis here ${"after ".repeat(60)}`;
  assert.match(snippet(text, ["needle"]), /^….*the needle is here .*…$/);
  assert.equal(snippet("See [[file:3 plan.pdf]]", ["none"]), "See plan.pdf");
});
