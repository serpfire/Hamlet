// What becomes of a deploy that stopped when something else moves before landing is resumed.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { rig, states, task, write } from "./queue-rig.ts";

const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 1000; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`never: ${what}`); };
const said = (dir: string, file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").trim().split("\n") : []);
/** A deploy that fails until `<name>-up` is there. It writes down which changes it put live. */
const surface = (dir: string, name: string, paths: string[]) => ({ name, paths, run: `node -e "const fs=require('fs');fs.appendFileSync('${dir}/began','${name}\\n');if(!fs.existsSync('${dir}/${name}-up'))process.exit(1);fs.appendFileSync('${dir}/live','${name}: '+fs.readdirSync('.').filter((f)=>/^[a-w].txt$/.test(f))+'\\n')"` });

test("an undo goes as soon as a deploy stops, resume waits for it, and the deploy that stopped brings nothing back", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [surface(dir, "site", ["**"])] }), { "x.txt": "0" }, { a: write("a.txt", "a") }), h = r.boot(), raw = h.repo.raw.bind(h.repo);
  let open = () => {}, pushes = 0;
  const gate = new Promise<void>((go) => (open = go));
  h.repo.raw = async (cwd: string, args: readonly string[], signal?: AbortSignal) => { if (args[0] === "push" && ++pushes === 2) await gate; return raw(cwd, args, signal); };
  h.engine.createSwarm("s", "g", [task("a")]);
  const idle = h.runner.untilIdle();
  await until(() => said(r.dir, "began").length > 0, "the deploy begins");
  await h.queue.undo("s/a", "it shows the wrong sum", "leave");
  await until(() => pushes === 2, "the undo goes by itself once the deploy has stopped");
  h.queue.resume();
  writeFileSync(join(r.dir, "site-up"), "");
  open();
  await idle;
  assert.deepEqual([states(h.store), r.main("a.txt"), said(r.dir, "live")], [{ a: "reverted" }, null, ["site:"]]);
});

test("what a deploy that stopped still owes goes out behind an undo's own, and is told as live then", async (t) => {
  const r = rig(t, (dir) => ({ deploys: [surface(dir, "api", ["b.txt"]), surface(dir, "site", ["a.txt"])] }), { "x.txt": "0" }, { a: write("a.txt", "a"), b: write("b.txt", "b") }), h = r.boot();
  const told = () => h.store.all("select ref from events where type = 'car.live'").map((e) => e.ref);
  h.queue.pause("gather");
  h.engine.createSwarm("s", "g", [task("a"), task("b")]);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
  assert.deepEqual([said(r.dir, "live"), told()], [[], []]);
  for (const name of ["api", "site"]) writeFileSync(join(r.dir, `${name}-up`), "");
  await h.queue.undo("s/a", "it shows the wrong sum", "leave");
  await h.runner.untilIdle();
  assert.deepEqual([said(r.dir, "live"), told()], [["site: b.txt", "api: b.txt"], ["s/b"]]);
});
