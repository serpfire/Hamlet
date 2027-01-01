// The rules of the random presses (random-moves-rig.ts) see what they are for: a fault is planted in the real queue for each, and named by it.
// Here those about what was pressed and who waits for whom. The others are in random-moves-rules-live.test.ts, since a file may take ten seconds.
import { test } from "node:test";
import { named, press } from "./random-moves-players.ts";

test("each rule about presses names the fault that it is for", (t) => named(t, {
  HELD: { moves: press("hold") }, PAUSE: {}, FREEZE: { moves: press("freeze") }, UNDO: { moves: press("undo", 60) }, MAIN: { moves: press("hold") }, NEEDS: { dep: true, moves: press("hold") }, STUCK: { bad: "a" }, RED: { bad: "a" },
}));
