// node src/setup.ts <a Git repository on this machine>: makes the folder Hamlet works in for that project, with its own clone and a first
// harness.json. It changes nothing in the repository it is given, and nothing that is there already.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

const ask = (command: string, args: readonly string[], cwd?: string): string | null => {
  try {
    return execFileSync(command, [...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null; // Not there, or it says no: each caller says what that means.
  }
};

/** A first harness.json, from what the project itself says. Only what was found is written, so nothing runs that is not there. */
export function firstSettings(name: string, repo: string, has: Readonly<{ codex: boolean; github: boolean }>, main: string): object {
  const at = join(repo, "package.json"), scripts: Record<string, string> = existsSync(at) ? (JSON.parse(readFileSync(at, "utf8")).scripts ?? {}) : {};
  const real = (s: string): boolean => typeof scripts[s] === "string" && !/no test specified/.test(scripts[s]);
  const tests = real("test") ? ["npm test"] : [], quick = ["lint", "typecheck"].filter(real).map((s) => `npm run ${s}`);
  return {
    name, repo: "repo", work: "work", ...(main === "main" ? {} : { main }),
    setup: existsSync(join(repo, "package-lock.json")) ? ["npm ci"] : [],
    allowChecks: [...new Set([...tests, ...quick, "node --test", "node --check"])],
    quickChecks: quick, landChecks: [...quick, ...tests],
    reviewers: [{ name: "general", provider: "claude", focus: "Look for real defects: wrong or missing behaviour, and what the change breaks.", paths: ["**"] }],
    ...(has.github ? { sources: ["issue", "pull"] } : {}),
    guide: {},
    rules: { slots: 2, providers: { claude: 2, ...(has.codex ? { codex: 1 } : {}) } },
  };
}

if (import.meta.main) {
  const given = process.argv[2];
  const stop = (why: string): never => (console.error(why), process.exit(1));
  if (!given) stop("usage: node src/setup.ts <a Git repository on this machine>");
  const from = ask("git", ["rev-parse", "--show-toplevel"], resolve(given)) ?? stop(`${given} is not a Git repository`);
  const origin = ask("git", ["remote", "get-url", "origin"], from) ?? stop("it has no remote called origin, and Hamlet lands its work by pushing there");
  const name = basename(from).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "project", home = join(homedir(), "Hamlet", name);
  if (existsSync(join(home, "harness.json"))) stop(`${home} is set up already`);
  mkdirSync(home, { recursive: true });
  if (!existsSync(join(home, "repo"))) execFileSync("git", ["clone", "--quiet", origin, join(home, "repo")], { stdio: "inherit" });
  const main = ask("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], join(home, "repo"))?.replace(/^origin\//, "") ?? "main";
  const github = /github\.com[:/]/.test(origin) && ask("gh", ["auth", "status"]) !== null;
  const settings = firstSettings(name, join(home, "repo"), { codex: ask("codex", ["--version"]) !== null, github }, main) as { landChecks: string[] };
  writeFileSync(join(home, "harness.json"), `${JSON.stringify(settings, null, 2)}\n`);
  if (settings.landChecks.length === 0) console.log(`No tests were found here, so landChecks is empty: a change would be pushed to ${main} on its review alone. Add your tests to it before you start.`);
  console.log(`Ready. Read the settings in ${join(home, "harness.json")}, above all landChecks: they are what a change must pass before it is pushed to ${main}.\nThen start it:\n  ./start.sh ${join(home, "harness.json")}`);
}
