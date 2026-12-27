// The list of what main itself fails: when a check comes on it, and that it leaves once it passes on main, whoever mended it.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { needs } from "../src/needs.ts";
import { redOnMain } from "../src/red.ts";
import { NO_BAD, rig, task, write } from "./queue-rig.ts";

/** Run only for a batch that changes a.txt, so a later batch says nothing of it. */
const FOR_A = { run: NO_BAD, paths: ["a.txt"] };
const card = (h: { engine: any; queue: any }) => needs(h.engine, h.queue).find((n) => n.id === "main");
const events = (h: { store: any }, type: string): any[] => h.store.all("select data from events where type = ? order by seq", type).map((e: any) => JSON.parse(e.data));

// Each has a remote and a clone of its own, so they go side by side.
describe("what main itself fails", { concurrency: true }, () => {
  it("a check that fails on main stays told while it fails, and goes with the batch that mends it, which never ran it", async (t) => {
    // The batch of b runs a check that fails once and then passes, which blames nobody and says nothing of what main fails.
    const once = (dir: string) => ({ run: `node -e "const f=require('fs'),p='${dir}/ran';const n=f.existsSync(p);f.writeFileSync(p,'');process.exit(n?0:1)"`, paths: ["b.txt"] });
    const r = rig(t, (dir) => ({ landChecks: [FOR_A, once(dir)] }), { "bad.txt": "bad" }, { a: write("a.txt", "a"), b: write("b.txt", "b"), c: (cwd) => rmSync(join(cwd, "bad.txt")) });
    const h = r.boot();
    h.engine.createSwarm("s", "g", [task("a")]);
    await h.runner.untilIdle();
    assert.deepEqual([r.main("a.txt"), redOnMain(h.store)], ["a", [NO_BAD]], "it landed all the same");
    h.engine.createSwarm("s2", "g", [task("b")]);
    await h.runner.untilIdle();
    assert.deepEqual([r.main("b.txt"), h.store.one("select count(*) n from flakes")!.n, redOnMain(h.store)], ["b", 1, [NO_BAD]], "a batch that mends nothing leaves it, also when its own failure was flaky");
    h.engine.createSwarm("s3", "g", [task("c", [], ["bad.txt"])]);
    await h.runner.untilIdle();
    assert.deepEqual([r.main("bad.txt"), redOnMain(h.store), card(h)], [null, [], undefined]);
    assert.deepEqual(events(h, "main.mended").map((e) => [e.checks, e.left]), [[[NO_BAD], []]]);
    assert.equal(h.queue.attention().some((a: any) => a.ref === "main"), false);
  });

  it("a check of a test file that main has no more leaves the list, and one that names a file Hamlet cannot place stays", async (t) => {
    const r = rig(t, () => ({}), { "sub/kept.test.mjs": "throw new Error('kept')" }, {});
    const h = r.boot(), kept = ["node --test sub/kept.test.mjs", "node /no/such/place/run-tests.mjs", "node --test sub/*.test.mjs"];
    h.store.set("main.red", JSON.stringify(["node --test old.test.mjs", ...kept]));
    h.store.tx(() => h.queue.red.look());
    await h.runner.untilIdle();
    assert.deepEqual(redOnMain(h.store), kept);
  });

  it("a look that cannot reach main leaves the list as it was, says why, and the next one asks again", async (t) => {
    const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
    const h = r.boot(), fetchMain = h.repo.fetchMain.bind(h.repo);
    h.store.set("main.red", JSON.stringify([NO_BAD]));
    h.repo.fetchMain = async () => { throw new Error("no way to GitHub"); };
    h.store.tx(() => (h.queue.red.look(), h.queue.red.look()));
    assert.equal(h.store.one("select count(*) n from effects where kind = 'red'")!.n, 1, "one that waits is enough");
    await h.runner.untilIdle();
    assert.deepEqual([redOnMain(h.store), events(h, "red.failed")[0].why], [[NO_BAD], "no way to GitHub"]);
    h.repo.fetchMain = fetchMain;
    h.store.tx(() => h.queue.red.look());
    await h.runner.untilIdle();
    assert.deepEqual(redOnMain(h.store), []);
  });

  it("what one look saw is not used once main has moved again", async (t) => {
    const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
    const h = r.boot(), list = h.repo.list.bind(h.repo);
    let moved = false;
    h.store.set("main.red", JSON.stringify([NO_BAD]));
    h.repo.list = async (sha: string) => {
      if (!moved) (moved = true, r.land("a peer breaks it", { "bad.txt": "bad" }), h.store.tx(() => h.queue.red.look()));
      return list(sha);
    };
    h.store.tx(() => h.queue.red.look());
    await h.runner.untilIdle();
    assert.deepEqual([moved, redOnMain(h.store), events(h, "main.mended")], [true, [NO_BAD], []]);
  });

  it("the card says that work still lands, and says that landing has stopped only when it has", async (t) => {
    const r = rig(t, () => ({}), { "x.txt": "0" }, { a: write("a.txt", "a") });
    const h = r.boot();
    h.store.set("main.red", '["npm test"]');
    const { why, otherwise } = card(h)!;
    assert.match(why, /stops nothing from landing\. .*npm test$/);
    assert.match(otherwise, /still lands and goes live/);
    h.store.set("queue.paused", "checking batch 3: a page of output");
    h.store.run("insert into batches (id, cars, state) values (3, '[]', 'failed')");
    assert.match(card(h)!.otherwise, /^Landing has stopped/);
  });
});
