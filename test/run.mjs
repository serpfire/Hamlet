// npm test: Hamlet's own tests, each file held to a time limit, as the tests of what it builds are. test/limits.json has the limit in
// seconds and the files that were over it when it began, which may grow by half. A file over its limit is run once more by itself,
// so a busy machine fails nothing. A test that fails in that run fails it all the same. `npm test -- <files and node's own test options>` runs some, and `--write` lowers the list.
import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { over } from "../src/times.ts";

// On Linux the fence gives what runs in it a /tmp of its own, so the repositories that tests make have to stand elsewhere.
const away = process.platform === "linux" && tmpdir().startsWith("/tmp") ? mkdtempSync(join(homedir(), ".hamlet-test-")) : null;
if (away) process.env.TMPDIR = away;
const LIMITS = join(import.meta.dirname, "limits.json"), limits = JSON.parse(readFileSync(LIMITS, "utf8"));
const args = process.argv.slice(2).filter((a) => a !== "--write"), folder = mkdtempSync(join(tmpdir(), "times-"));
const named = args.filter((a) => /\.test\.\w+$/.test(a)), options = args.filter((a) => !named.includes(a));
const files = named.length > 0 ? named.map((f) => relative(process.cwd(), f)) : globSync("test/**/*.test.ts");

/** Runs these files and gives node's exit code and each file's milliseconds, loading included. */
function run(some) {
  const to = join(folder, "times.jsonl");
  const { status } = spawnSync(process.execPath, ["--test", ...options, "--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${join(import.meta.dirname, "file-times.mjs")}`, `--test-reporter-destination=${to}`, ...some], { stdio: "inherit" });
  const times = Object.fromEntries(readFileSync(to, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map(([file, ms]) => [relative(process.cwd(), file), ms]));
  return { status: status ?? 1, times };
}

const all = run(files), slow = all.status === 0 ? over(all.times, limits, new Set()) : [];
const again = slow.map((s) => run([s.file])), still = again.flatMap((r) => over(r.times, limits, new Set())), failed = again.find((r) => r.status !== 0);
for (const s of still) console.log(`✖ ${s.file} takes ${s.took} seconds by itself and may take ${s.allowed}: make a Git repository once for the file and copy it, wait for the thing itself and not for the clock, or split the file`);
if (all.status === 0 && process.argv.includes("--write")) {
  const left = Object.entries(limits.slow).map(([f, was]) => [f, Math.min(was, Math.round((all.times[f] ?? was * 1000) / 100) / 10)]).filter(([, now]) => now > limits.limitSeconds);
  writeFileSync(LIMITS, `${JSON.stringify({ ...limits, slow: Object.fromEntries(left) }, null, 2)}\n`);
}
for (const f of [folder, away]) if (f) rmSync(f, { recursive: true, force: true, maxRetries: 5 });
process.exitCode = all.status !== 0 ? all.status : failed ? failed.status : still.length > 0 ? 1 : 0;
