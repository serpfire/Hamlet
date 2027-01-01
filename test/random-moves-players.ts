// What the tests of the random presses' own rig share: a plan with nothing in it, one press, and players that leave nothing behind.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { FAULTS, Player, type Plan } from "./random-moves-rig.ts";

export const press = (kind: Plan["moves"][number]["kind"], at = 5, key = "a"): Plan["moves"] => [{ at, kind, key, ms: 50 }];
export const quiet: Plan = { slow: null, down: false, dep: false, gather: true, bad: null, yes: null, moves: [] };

/** Players with a folder of their own, and both gone when the test ends. */
export function players(t: TestContext, many: number, most?: number): Readonly<{ folder: string; all: Player[] }> {
  const folder = mkdtempSync(join(tmpdir(), "rules-")), all = Array.from({ length: many }, () => new Player(folder, most));
  t.after(() => (all.forEach((p) => p.end()), rmSync(folder, { recursive: true, force: true, maxRetries: 5 })));
  return { folder, all };
}

/** Plants each of these faults, with what its plan needs for it to come out, and sees that its rule names it. */
export async function named(t: TestContext, plans: Partial<Record<keyof typeof FAULTS, Partial<Plan>>>): Promise<void> {
  const left = Object.entries(plans), said: Record<string, string[]> = {};
  await Promise.all(players(t, 4).all.map(async (player) => {
    for (let next = left.shift(); next; next = left.shift()) said[next[0]] = await player.tried({ ...quiet, ...next[1], fault: next[0] as keyof typeof FAULTS });
  }));
  for (const [rule, lines] of Object.entries(said)) assert.ok(lines.some((l) => l.startsWith(`${rule}: `)), `${rule} was not named, but: ${lines.join("\n")}`);
}
