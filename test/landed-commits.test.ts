// Each landed change is known by its own commit, or by none when main held it already: a push whose answer was lost and a
// change that somebody put on main by hand once had an undo take out another change.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { rig, states, task, write } from "./queue-rig.ts";

type Rig = ReturnType<typeof rig>;
type Hamlet = ReturnType<Rig["boot"]>;

/** What Hamlet takes for a change's own commit. */
const own = (r: Rig, h: Hamlet, k: string): string | null => { const at = h.store.one("select landed from cars where task = ?", `s/${k}`)!.landed; return at && r.git(join(r.dir, "origin.git"), "log", "-1", "--format=%s", at); };

/** The first push goes through at the remote, and git then ends as it does when the connection breaks before the answer. */
function loseAnswer(h: Hamlet, then: () => void = () => {}): void {
  const raw = h.repo.raw.bind(h.repo);
  let lost = false;
  h.repo.raw = async (...given) => {
    const ran = await raw(...given);
    if (given[1][0] !== "push" || lost) return ran;
    lost = true;
    then();
    return { ...ran, code: 128, out: "fatal: the remote end hung up unexpectedly", stdout: "" };
  };
}
const gathered = async (t: Parameters<typeof rig>[0], keys: readonly string[], config: object = {}) => {
  const r = rig(t, () => config, { "x.txt": "0" }, Object.fromEntries(keys.map((k) => [k, write(`${k}.txt`, k)]))), h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", keys.map((k) => task(k)));
  await h.runner.untilIdle();
  return { r, h, go: async () => { h.queue.resume(); await h.runner.untilIdle(); } };
};

test("after a push whose answer was lost an undo takes out the right change", async (t) => {
  const { r, h, go } = await gathered(t, ["a", "b"]);
  loseAnswer(h);
  await go();
  assert.deepEqual([own(r, h, "a"), own(r, h, "b")], ["Add a", "Add b"]);
  await h.queue.undo("s/a", "it is wrong", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([r.main("a.txt"), r.main("b.txt"), states(h.store)], [null, "b", { a: "reverted", b: "landed" }]);
});

test("a push whose answer was lost is known as landed also when main cannot be fetched after it", async (t) => {
  const { r, h, go } = await gathered(t, ["a"]), raw = h.repo.raw.bind(h.repo);
  let locked = 0;
  h.repo.raw = async (...given) => (given[1][0] === "fetch" && locked-- > 0 ? { code: 128, out: "error: cannot lock ref", stdout: "", stderr: "" } : raw(...given));
  loseAnswer(h, () => (locked = 3));
  await go();
  assert.deepEqual([h.queue.paused, states(h.store), own(r, h, "a")], [null, { a: "landed" }, "Add a"]);
});

test("a change that is on main already is known by no commit, its undo says so, and the search for a clash passes it by", async (t) => {
  const { r, h, go } = await gathered(t, ["a", "b", "c"], { landChecks: [`node -e "process.exit(['a.txt', 'c.txt'].every((f) => require('fs').existsSync(f)) ? 1 : 0)"`] });
  r.land("b by hand", { "b.txt": "b" });
  // It stands last in its batch, whoever was done first.
  h.store.run("update cars set rowid = rowid + 10 where task = 's/b'");
  await go();
  const { guilty, beside } = JSON.parse(h.store.one("select data from events where type = 'batch.blamed'")?.data ?? "{}");
  // Which of the two is sent back hangs on who was done first.
  assert.deepEqual([own(r, h, "b"), states(h.store).b, [guilty, beside].flat().sort()], [null, "landed", ["s/a", "s/c"]]);
  await assert.rejects(h.queue.undo("s/b", "it is wrong", "leave"), /reached main another way/);
});

test("a yes that is taken back after the push went through comes too late, and is said to", async (t) => {
  const r = rig(t, () => ({ rules: { oneWay: { touches: [], paths: ["guard/**"] } } }), { "x.txt": "0" }, { a: write("guard/a.txt", "a") }), h = r.boot();
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a", [], ["guard/a.txt"])]);
  await h.runner.untilIdle();
  h.queue.release("s/a", "owner");
  loseAnswer(h, () => void h.store.tx(() => h.queue.takeYesBack("s/a", "owner")));
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([states(h.store).a, r.main("guard/a.txt")], ["landed", "a"]);
});
