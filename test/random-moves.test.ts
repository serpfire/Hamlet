// Landing under random presses (random-moves-rig.ts), with rules that hold whatever is pressed and in whatever order. A few fixed plans run
// with the other tests, chosen for how many planted faults they catch together. At night Hamlet plays new ones (src/night-moves.ts).
// By hand: MOVES=100 MOVES_FROM=5000 node --test test/random-moves.test.ts. MOVES_TO names a file for what came out, kept up to date with each plan.
import assert from "node:assert/strict";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { planOf, Player, shortest, words } from "./random-moves-rig.ts";

const { MOVES, MOVES_FROM = "1", MOVES_TO } = process.env, SIDE = 4, SHOWN = 3;
const PLANS = MOVES === undefined ? [11, 15, 16, 18, 22] : Array.from({ length: Number(MOVES) }, (_, i) => Number(MOVES_FROM) + i);

test("whatever is pressed while work lands: every press is kept to, and main, the live app and what Hamlet says of them agree in the end", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "moves-")), players = Array.from({ length: Math.min(SIDE, PLANS.length) }, () => new Player(folder));
  t.after(() => (players.forEach((p) => p.end()), rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));
  const left = [...PLANS], broke: { seed: number; said: string[]; text: string }[] = [];
  let played = 0;
  const told = (): string => (broke.length === 0 ? "" : `${broke.length} of ${played} plans broke a rule (${broke.map((b) => b.seed).join(", ")}).\n${broke.slice(0, SHOWN).map((b) => b.text).join("\n")}`);
  // Whoever reads it may have ended this in the middle, so it is never there by half.
  const keep = (): void => { if (MOVES_TO) (writeFileSync(`${MOVES_TO}.new`, JSON.stringify({ played, broke: told() })), renameSync(`${MOVES_TO}.new`, MOVES_TO)); };
  await Promise.all(players.map(async (player) => {
    for (let seed = left.shift(); seed !== undefined; seed = left.shift()) {
      const said = await player.tried(planOf(seed));
      played += 1;
      if (said.length > 0) broke.push({ seed, said, text: `Plan ${seed}: ${words(planOf(seed))}\n  ${said.join("\n  ")}` });
      keep();
    }
  }));
  await Promise.all(broke.slice(0, SHOWN).map(async (b, i) => {
    const { plan, said } = await shortest(players[i], planOf(b.seed), b.said);
    b.text = `Plan ${b.seed}, shortened: ${words(plan)}\n  ${said.join("\n  ")}`;
    keep();
  }));
  assert.equal(told(), "");
});
