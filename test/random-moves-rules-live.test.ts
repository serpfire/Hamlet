// As in random-moves-rules.test.ts, for the rules about what is on main, what goes live and what is said of it.
import { test } from "node:test";
import { named, press } from "./random-moves-players.ts";

// A press at 999 falls once all else has come to rest.
test("each rule about main and the live app names the fault that it is for", (t) => named(t, {
  COMMIT: {}, LOST: { moves: press("main moves") }, LATE: { gather: false }, ORDER: { moves: [...press("undo", 999), ...press("undo", 999, "b")] }, CHECK: { moves: press("live check fails") }, TOLD: {}, RUNNER: {},
}));
