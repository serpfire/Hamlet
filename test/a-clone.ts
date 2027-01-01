// A clone of Hamlet with one commit, and as little in it as the commands of the improvement loop look for before they begin.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Makes it at `at`, and gives the full id of its commit. `fence` is what its code says of the folders that are shut. */
export function aClone(at: string, fence = "HARNESS_SHUT"): string {
  const git = (...args: string[]): string => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
  mkdirSync(join(at, "src"), { recursive: true }), writeFileSync(join(at, "src/exec.ts"), `// ${fence}\n`), copyFileSync(join(import.meta.dirname, "../package-lock.json"), join(at, "package-lock.json"));
  git("init", "-q"), git("add", "."), git("commit", "-qm", "the code");
  return git("rev-parse", "HEAD");
}
