// A plan of random presses (random-moves-rig.ts) that hangs or ends the process that plays it is told too.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { players, press, quiet } from "./random-moves-players.ts";

test("a plan that never lets go of its process is ended and told with where it stood, and the next one is played", async (t) => {
  const { folder, all: [player] } = players(t, 1, 5000);
  const said = (await player.tried({ ...quiet, moves: [...press("freeze"), ...press("hang", 10)] })).join("\n");
  assert.match(said, /^HANG: not settled after 5 seconds\npressed: freeze@5\nit stands so: .*"a":"batched".*"state":"building"/);
  const next = player.tried(quiet);
  setTimeout(() => player.end(), 500);
  assert.match((await next)[0], /^CRASH: what played it ended with SIGKILL/);
  assert.deepEqual(readdirSync(folder), []);
});
