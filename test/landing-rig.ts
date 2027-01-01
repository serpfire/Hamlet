// A land queue on which a test has things go wrong for as long as it wants: each by a file that it puts into the rig's folder and takes away.
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { put, rig } from "./queue-rig.ts";

type Script = Parameters<typeof rig>[3];
export const until = async (ok: () => boolean, what: string): Promise<void> => { for (let i = 0; i < 1500; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`never: ${what}`); };

/** Each change is a file of its own and says in it which version it is: a1, and a2 once its agent has made it anew. `down-site` has the site's
    deploy fail and `hang` has every deploy wait. `sick` and `red` hold words with which the live check and the slow check fail, and the slow
    check ends once `slow-may-end` is there. `refused` has the remote refuse each push. */
export function world(t: TestContext, keys: readonly string[], { sites = { site: ["**"] }, slow = false, script = {} }: Readonly<{ sites?: Record<string, string[]>; slow?: boolean; script?: Script }> = {}) {
  const r = rig(t, (dir) => {
    const sh = (name: string, text: string): string => (writeFileSync(join(dir, name), text.replaceAll("DIR", dir)), `sh ${join(dir, name)}`);
    const deploy = sh("deploy.sh", "touch DIR/begun-$1\nwhile [ -e DIR/hang ]; do sleep 0.02; done\n[ ! -e DIR/down-$1 ] || exit 1\ncat [a-w]*.txt > DIR/live-$1 2>/dev/null\necho $1: $(cat DIR/live-$1) >> DIR/log\n");
    const live = sh("live.sh", "[ ! -e DIR/sick ] || ! grep -qf DIR/sick DIR/live-$1\n"), check = sh("slow.sh", "while [ -e DIR/slow.sh ] && [ ! -e DIR/slow-may-end ]; do sleep 0.02; done\n[ ! -e DIR/red ] || ! cat [a-w]*.txt | grep -qf DIR/red\n");
    sh("origin.git/hooks/pre-receive", "#!/bin/sh\n[ ! -e DIR/refused ]\n"), chmodSync(join(dir, "origin.git/hooks/pre-receive"), 0o755);
    return { allowChecks: ["node", "sh"], deploys: Object.entries(sites).map(([name, paths]) => ({ name, paths, run: `${deploy} ${name}`, verify: `${live} ${name}` })), landChecks: slow ? [{ run: check, slow: true }] : [] };
  }, { "x.txt": "0" }, { ...Object.fromEntries(keys.map((k) => [k, (cwd: string, turn: number) => put(cwd, `${k}.txt`, `${k}${turn}\n`)])), ...script }), h = r.boot(), at = (name: string) => join(r.dir, name);
  h.queue.pollMs = 30;
  return {
    r, h, has: (name: string) => existsSync(at(name)), make: (name: string, text = "") => writeFileSync(at(name), text), drop: (...names: string[]) => names.forEach((n) => rmSync(at(n), { force: true })),
    gone: () => renameSync(at("origin.git"), at("gone.git")), back: () => renameSync(at("gone.git"), at("origin.git")),
    /** What each deploy that went through put live. */
    log: (): string[] => (existsSync(at("log")) ? readFileSync(at("log"), "utf8").trim().split("\n") : []),
    told: (): string[] => h.store.all("select ref from events where type = 'car.live' order by seq").map((e) => e.ref),
    batch: (id: number) => h.store.one("select * from batches where id = ?", id)!,
  };
}
