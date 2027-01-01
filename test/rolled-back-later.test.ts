// A rollback that comes only after other work has landed, and the slow checks that lead to it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { until, world } from "./landing-rig.ts";
import { states, task } from "./queue-rig.ts";

type World = ReturnType<typeof world>;
/** What the agents of the changes that came out were told, and what main's own history says. */
const reasons = ({ r, h }: World): string[] => [...h.store.all("select data from events where type = 'car.ejected' order by seq").map((e) => JSON.parse(e.data).why), r.git(`${r.dir}/origin.git`, "log", "--format=%b", "--grep=^Revert", "main")];

// Each has a queue of its own and mostly waits for Git, so they go side by side.
describe("a rollback after other work has landed", { concurrency: true }, () => {
  test("what landed later and builds on it comes out with it, and both come back in their order", async (t) => {
    const w = world(t, ["a", "b", "c"], { slow: true }), { r, h } = w, added = () => r.log().filter((l) => /^(Add|Revert)/.test(l)).reverse();
    w.make("red", "a1");
    h.engine.createSwarm("s", "g", [task("a"), task("b", ["a"], ["b.txt"], [`node -e "const t=setInterval(()=>{if(require('fs').existsSync('${r.dir}/a-is-live'))clearInterval(t)},20)"`]), task("c")]);
    const idle = h.runner.untilIdle();
    // So b never rides in the batch of a.
    await until(() => w.told().includes("s/a"), "a is live");
    w.make("a-is-live");
    await until(() => w.told().length === 3, "all are live");
    w.make("slow-may-end");
    await idle;
    const log = added(), out = log.indexOf("Revert batch " + h.store.one("select json_extract(data, '$.batch') b from events where type = 'car.landed' and ref = 's/a'")!.b);
    assert.ok(out > 0, log.join());
    assert.deepEqual([h.queue.paused, states(h.store), log.slice(out + 1), r.main("a.txt"), r.main("b.txt"), r.main("c.txt")], [null, { a: "landed", b: "landed", c: "landed" }, ["Add a", "Add b"], "a2", "b2", "c1"]);
    assert.match(reasons(w).join("\n"), /It came out of main together with batch \d+, which it builds on: it breaks a check/);
  });

  test("slow checks for which Git could make no folder are run again, and Hamlet goes on", async (t) => {
    const w = world(t, ["a"], { slow: true }), { h } = w, at = h.repo.at.bind(h.repo);
    let failed = 0;
    h.repo.at = async (name, sha) => { if (name.startsWith("prove-") && failed++ === 0) throw new Error("fatal: failed to read worktrees/x/commondir"); return at(name, sha); };
    w.make("slow-may-end");
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    assert.deepEqual([states(h.store), failed, w.batch(1).proof], [{ a: "landed" }, 2, "its slow checks passed after it landed"]);
  });
});
