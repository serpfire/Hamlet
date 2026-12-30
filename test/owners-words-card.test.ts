// A held change that goes on a card about related work, or that is cleared (owners-words-rig.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { hold, PLACES, WAYS, world } from "./owners-words-rig.ts";
import { no } from "./rulings-rig.ts";

test("a card or a clear lets a held change go only as the owner meant it", (t) => hold(t, /^a held change(?:, on a card| that is cleared)/));

test("a no from while the change was built is shown when it is cleared, whichever way it came", async (t) => {
  const w = world(t, no);
  // Before it is built there is nothing to send back.
  const ways = Object.entries(WAYS).filter(([way]) => !way.includes("sent back"));
  for (const [way, say] of ways) say(w, `no: ${way}`);
  await w.runner.untilIdle();
  await PLACES["a held change that is cleared"](w, "", "");
  for (const [way] of ways) assert.ok(w.asked[0].includes(`no: ${way}`), way);
});
