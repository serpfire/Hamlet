import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import { Learning } from "../src/learn.ts";
import { Progress } from "../src/progress.ts";
import { Store } from "../src/store.ts";

const MIN = 60_000, PULL = "https://github.com/acme/app/pull/22";

function fresh(...titles: string[]) {
  let now = MIN;
  const store = new Store(":memory:", () => now), learning = new Learning(new Engine(store, RULES)), progress = new Progress(store, learning), { builds } = progress;
  const ids = titles.map((t) => learning.suggest(t, `why ${t}`));
  ids.forEach((i) => learning.settle(i, "accepted", "orchestrator", "yes"));
  const shown = (id: number) => (({ stage, note }) => [stage, note])((progress.page() as any).waiting.find((i: any) => i.id === id));
  return { store, learning, progress, builds, ids, shown, page: () => progress.page() as any, pass: (ms: number) => void (now += ms) };
}

test("a tap is kept until the computer that builds asks, one is built at a time in the order of the taps, and it ends at a pull request", () => {
  const { builds, ids: [a, b, c], shown, page, pass } = fresh("a", "b", "c");
  assert.equal(page().builder, null);
  assert.throws(() => builds.hand(a, "owner"), /not switched on/, "without the job a tap would start nothing");
  assert.deepEqual(builds.take(), { stop: [] });
  assert.equal(page().builder.awake, true);
  pass(10 * MIN), builds.hand(b, "owner"), builds.hand(a, "owner");
  assert.deepEqual([page().builder.awake, shown(b), shown(c)], [false, ["handed", undefined], [undefined, undefined]]);
  assert.throws(() => builds.hand(b, "owner"), /already/);
  const { take } = builds.take();
  assert.deepEqual([take!.id, take!.title, take!.why, shown(b)[0], shown(a)[0]], [b, "b", "why b", "building", "handed"]);
  assert.deepEqual(builds.take(), { going: { id: b, run: take!.run }, stop: [] }, "the next one waits for it");
  builds.tell(b, take!.run, "asks", "a question"), assert.deepEqual([shown(b), builds.take().going!.id], [["asks", "a question"], b]);
  assert.throws(() => builds.tell(b, take!.run, "ready", "javascript:alert(1)"), /names its pull request/);
  builds.tell(b, take!.run, "building"), builds.tell(b, take!.run, "ready", PULL);
  assert.deepEqual([shown(b), builds.take().take!.id], [["ready", PULL], a]);
  assert.throws(() => builds.hand(b, "owner"), /waits to go live/);
});

test("one that stopped says why and can be built again, and word of the first try does not touch the second", () => {
  const { store, builds, ids: [a], shown } = fresh("a");
  builds.take(), builds.hand(a, "owner");
  const first = builds.take().take!.run;
  builds.tell(a, first, "building");
  assert.equal(store.one("select count(*) n from events where type = 'improvement.building'")!.n, 1, "the same again is not written down");
  builds.tell(a, first, "stopped", "on main already"), assert.deepEqual(shown(a), ["stopped", "on main already"]);
  builds.hand(a, "owner");
  const second = builds.take().take!.run;
  assert.notEqual(second, first);
  assert.throws(() => builds.tell(a, first, "ready", PULL), /no build/);
  assert.equal(shown(a)[0], "building");
});

test("what the owner takes back, or what is settled meanwhile, is stopped, and the next one begins", () => {
  const { learning, builds, ids: [a, b, c, d], shown } = fresh("a", "b", "c", "d");
  builds.take(), [a, b, c].forEach((i) => builds.hand(i, "owner"));
  const one = builds.take().take!.run;
  builds.withdraw(b, "owner"), builds.withdraw(a, "owner");
  assert.throws(() => builds.withdraw(d, "owner"), /not being built/);
  builds.tell(a, one, "ready", PULL), assert.deepEqual([shown(a), shown(b)], [[undefined, undefined], [undefined, undefined]], "what its session still says changes nothing");
  const next = builds.take();
  assert.deepEqual([next.stop.map((s) => s.id).sort(), next.stop.some((s) => s.id === a && s.run === one), next.take!.id], [[a, b].sort(), true, c]);
  learning.settle(c, "built", "orchestrator", "commit 1");
  const after = builds.take();
  assert.deepEqual([after.going, after.take, after.stop.some((s) => s.id === c)], [undefined, undefined, true]);
});

test("only the owner's own hand starts or stops a build, and only a session looks after it", () => {
  const { store, learning, progress, ids: [a] } = fresh("a"), engine = new Engine(store, RULES);
  const tools = makeTools(engine, {} as any, {} as any, {} as any, learning, undefined, undefined, undefined, undefined, undefined, undefined, progress);
  const call = (name: string, args: object, by: string) => callTool(tools, name, args as any, by);
  call("take_build", {}, "session:builds");
  for (const by of ["orchestrator", "session:x", "relay:x"]) for (const name of ["build_improvement", "stop_build"]) assert.throws(() => call(name, { improvement: a }, by), /only [Tt]he owner/, `${name} by ${by}`);
  assert.throws(() => call("take_build", {}, "orchestrator"), /only [Tt]he owner/);
  call("build_improvement", { improvement: a }, "owner");
  const { take } = call("take_build", {}, "session:builds") as any;
  call("tell_build", { improvement: a, run: take.run, state: "ready", note: PULL }, "session:builds");
  assert.equal(progress.builds.stages().get(a)!.stage, "ready");
});
