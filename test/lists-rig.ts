// What the tests of the generated lists share: a small project whose list is made from its files.
import { rig, task } from "./queue-rig.ts";

// The list holds the names of all files in src/, as git's index has them, and one line for each that says "slow". A file that says
// "odd" is one the check refuses whatever the list says, as a file is that nobody has sorted.
const MAKE = `import { execFileSync } from "node:child_process"; import { readFileSync, writeFileSync } from "node:fs";
export const text = () => execFileSync("git", ["ls-files", "--", "src"], { encoding: "utf8" }).split("\\n").filter(Boolean).map((f) => f + " " + readFileSync(f, "utf8")).join("\\n");
if (process.argv[2] === "write") { if (text().includes("stop")) { writeFileSync("page/list.txt", "half"); process.exit(3); } writeFileSync("page/list.txt", text()); }`;
const CHECK = `import { readFileSync } from "node:fs"; import { text } from "./make.mjs";
if (text().includes("odd")) { console.log("Error: an odd file"); process.exit(1); }
if (readFileSync("page/list.txt", "utf8") !== text()) { console.log("Error: page/list.txt is out of date"); process.exit(1); }`;
export const START = { "make.mjs": MAKE, "check.mjs": CHECK, "src/x": "0", "page/list.txt": "src/x 0" };
/** The start, with a writer that first does this. `process.cwd()` is the worktree that it writes in. */
export const first = (does: string) => ({ ...START, "make.mjs": START["make.mjs"].replace('=== "write") {', `=== "write") { ${does}`) });
export const IN_BATCH = "/batch-\\d+$/.test(process.cwd())";
export const LISTS = [{ run: "node make.mjs write", files: ["page/list.txt"], paths: ["src/**"] }];
export const config = (more: object = {}) => () => ({ generated: LISTS, landChecks: ["node check.mjs"], ...more });
export const own = (key: string, deps: string[] = [], checks = ["node check.mjs"]) => task(key, deps, [`src/${key}`], checks);
export const events = (h: { store: { all: (sql: string, ...a: any[]) => any[] } }, type: string) => h.store.all("select ref, data from events where type = ? order by seq", type).map((e) => ({ ref: e.ref, ...JSON.parse(e.data) }));

export async function together(h: ReturnType<ReturnType<typeof rig>["boot"]>, tasks: ReturnType<typeof task>[]): Promise<void> {
  h.queue.pause("let them gather");
  h.engine.createSwarm("s", "g", tasks);
  await h.runner.untilIdle();
  h.queue.resume();
  await h.runner.untilIdle();
}
