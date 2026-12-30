import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { rig } from "./queue-rig.ts";

test("a followed checkout gets every new main, keeps a newer one, and one that cannot is told of once", async (t) => {
  const r = rig(t, (dir) => ({ follow: [join(dir, "peer"), join(dir, "gone")] }), { "a.txt": "a" }, {}), { repo } = r.boot(), peer = join(r.dir, "peer"), told: string[] = [];
  repo.onStale = (at) => void told.push(at);
  const main = (): string => r.git(peer, "rev-parse", "refs/remotes/origin/main"), first = main();
  r.land("next", { "a.txt": "b" });
  const second = main();
  r.git(peer, "update-ref", "refs/remotes/origin/main", first);
  r.git(peer, "checkout", "-q", first);
  assert.equal(await repo.fetchMain(), second);
  assert.deepEqual([main(), r.git(peer, "rev-parse", "HEAD")], [second, first], "only its copy of main moves, not what is checked out");
  // Someone else fetched a newer main there.
  r.git(peer, "checkout", "-q", "-B", "ahead", second);
  r.git(peer, "commit", "-q", "--allow-empty", "-m", "newer");
  const newer = r.git(peer, "rev-parse", "HEAD");
  r.git(peer, "update-ref", "refs/remotes/origin/main", newer);
  await Promise.all([repo.fetchMain(), repo.fetchMain()]);
  assert.equal(main(), newer);
  assert.deepEqual(told, [join(r.dir, "gone")]);
});

test("a fault in telling of a checkout that falls behind stops no later look at main", async (t) => {
  const r = rig(t, (dir) => ({ follow: [join(dir, "gone")] }), { "a.txt": "a" }, {}), { repo } = r.boot(), said = t.mock.method(console, "error", () => {});
  let told = 0;
  repo.onStale = () => { told += 1; if (told === 1) throw new Error("the store is busy"); };
  const main = await repo.fetchMain();
  assert.equal(await repo.fetchMain(), main);
  await repo.fetchMain();
  assert.equal(told, 2, "it is told again until it was heard, and then no more");
  assert.ok(said.mock.calls.some((c) => /nobody was told/.test(String(c.arguments[0]))));
});

test("a followed checkout that hangs is given up on, and told of with why", async (t) => {
  const r = rig(t, (dir) => ({ follow: [join(dir, "peer")] }), { "a.txt": "a" }, {}), { repo } = r.boot(), told: string[] = [];
  t.mock.method(console, "error", () => {});
  repo.followMs = 0, repo.onStale = (_, why) => void told.push(why);
  assert.equal(await repo.fetchMain(), r.git(join(r.dir, "peer"), "rev-parse", "HEAD"));
  assert.deepEqual(told, ["it took longer than 0 seconds"]);
  const rounds = t.mock.method(repo as unknown as { follow: () => Promise<void> }, "follow", () => new Promise<void>((done) => setTimeout(done, 300)));
  await Promise.all(Array.from({ length: 6 }, () => repo.fetchMain()));
  assert.ok(rounds.mock.callCount() <= 3, "looks that wait share one round");
});
