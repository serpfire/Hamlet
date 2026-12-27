import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { TurnResult } from "../src/engine.ts";
import type { Looks } from "../src/look.ts";
import { Runner } from "../src/runner.ts";
import { answered, show } from "../src/tour.ts";
import { markUndrawn, unmarkUndrawn } from "../src/undrawn.ts";
import { ASK, OPTION, rig, STORE, WHY, yes } from "./undrawn-rig.ts";

/** A task that is built by the real engine, with the real checks. `asks` says in which turns its builder asks the owner, and `during` happens after the second reader has answered, while the task is still checked. */
async function built(t: TestContext, asks: (turn: number) => boolean, during: (r: Awaited<ReturnType<typeof rig>>) => void = () => {}) {
  const r = await rig(t, STORE, yes), looks = { missing: async () => [] } as unknown as Looks;
  let turns = 0;
  const turn = async (): Promise<TurnResult> => {
    if (asks((turns += 1))) await show(r.engine, looks, "s/a", "The reports page.", [ASK]);
    return { outcome: "finished", summary: "done" };
  };
  const check: typeof r.ports.check = async (...input) => {
    const result = r.ports.check(...input);
    while (r.store.one("select 1 from events where type = 'undrawn.read'") === undefined && r.store.one("select 1 from events where type = 'undrawn.unmarked'") === undefined) if (await Promise.race([result.then(() => true), new Promise<false>((go) => setTimeout(go, 1, false))])) return result;
    if (r.store.one("select count(*) n from events where type = 'during'")!.n === 0) r.store.event("during", "s/a"), during(r);
    return result;
  };
  const runner = new Runner(r.engine, { turn, check }), state = (): string => r.store.one("select state from tasks where id = 's/a'")!.state;
  /** The owner answers, and what waited goes on, as the page does it. */
  const answer = async (): Promise<void> => {
    answered(r.engine, "s/a", 0, "Looks right");
    r.store.tx(() => r.engine.looked("s/a"));
    await runner.untilIdle();
  };
  return { ...r, runner, state, answer, turns: () => turns };
}

test("a mark that comes while the owner has a question open does not pass over it", async (t) => {
  const r = await built(t, (n) => n === 1);
  await r.alter({ "web/labels.js": `${OPTION}// two\n` });
  await r.runner.untilIdle();
  assert.equal(r.state(), "waiting", "two versions were made, and the owner was asked");
  await r.tool("draws_nothing", { task: "s/a", why: WHY });
  await r.runner.untilIdle();
  assert.deepEqual([r.turns(), r.asked.length], [2, 1], "the mark woke its builder, and a second reader said yes");
  assert.equal(r.state(), "waiting", "and the question still waits for the owner");
  assert.match(r.asked[0], /[Tt]he owner was asked about how its screen looks[\s\S]*- \/reports, on "All orders": Is the short name clear\?/);
  await r.answer();
  assert.deepEqual([r.state(), r.turns(), r.asked.length], ["done", 2, 1]);
});

test("a mark that was there before the builder asked does not pass over the question either", async (t) => {
  const r = await built(t, (n) => n === 1);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  await r.runner.untilIdle();
  assert.deepEqual([r.state(), r.asked.length], ["waiting", 1]);
  await r.answer();
  assert.equal(r.state(), "done");
});

test("a question open when the owner wakes in the middle of a check waits for the owner", async (t) => {
  const r = await built(t, (n) => n === 1, (it) => it.sleep(false));
  r.sleep(true), markUndrawn(r.store, "s/a", WHY, "orchestrator");
  await r.runner.untilIdle();
  assert.deepEqual([r.state(), r.asked.length], ["waiting", 1]);
});

test("a mark that is taken off in the middle of a check no longer lets the work pass", async (t) => {
  let checks = 0;
  const r = await built(t, () => false, (it) => (checks += 1, unmarkUndrawn(it.store, "s/a", "orchestrator")));
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  await r.runner.untilIdle();
  assert.equal(checks, 1), assert.notEqual(r.state(), "done");
  assert.match(r.store.all("select data from events where type = 'checks.ended' order by seq").map((e) => e.data).join("\n"), /no longer counts as a change that nobody can see[^]*at least 2 versions/);
});

test("a marked task whose builder asked nothing goes on by itself", async (t) => {
  const r = await built(t, () => false);
  markUndrawn(r.store, "s/a", WHY, "orchestrator");
  await r.runner.untilIdle();
  assert.equal(r.state(), "done");
});
