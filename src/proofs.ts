// How one test file is run here, and whether a run of it says anything.
import { isTest } from "./blame.ts";
import { commandWords, type Project } from "./project.ts";

/** The right command for one test file, or null when the project does not say. */
export function testCommand(project: Pick<Project, "tests">, file: string): string | null {
  const row = project.tests.find((t) => file.startsWith(t.under));
  return row === undefined || !/^[\w@.+/-]+$/.test(file) || file.split("/").includes("..") ? null : row.run.replaceAll("FILE", file).replaceAll("REST", file.slice(row.under.length));
}

/** The one test file that a command made by `testCommand` runs, or null when it is not one of those. */
export function testOf(project: Pick<Project, "tests"> | undefined, command: string): string | null {
  const file = command.split(" ").at(-1)!;
  return (project?.tests ?? []).map((t) => (t.run.includes("FILE") ? file : `${t.under}${file}`)).find((f) => testCommand(project!, f) === command) ?? null;
}

/** The commands that run the test files a proof names, each the right way. A proof that names none, or picks one test by its
    name, is run as it was given. */
export function commandsFor(project: Pick<Project, "tests">, command: string, paths: readonly string[]): string[] {
  const words = commandWords(command);
  if (words.some((w) => /^(?:-t|--testNamePattern|--test-name-pattern)\b/.test(w))) return [command];
  const at = words.indexOf("--prefix"), prefix = at < 0 ? null : words[at + 1];
  const whole = (w: string): string => paths.find((p) => p === w || p.endsWith(`/${w}`)) ?? (prefix !== null && !w.startsWith(`${prefix}/`) ? `${prefix}/${w}` : w);
  const right = [...new Set(words.slice(1).filter((w) => isTest(w)).map(whole))].map((f) => testCommand(project, f));
  return right.length === 0 || right.some((c) => c === null) ? [command] : (right as string[]);
}

/** Why a run says nothing about the code, or null when it does. */
export function idle(out: string): string | null {
  if (/No test files found|No test suite found in file|Could not find '[^']*'|No tests? found/i.test(out)) return "no test was found, so nothing was tested";
  if (/Failed to load config|Startup Error/i.test(out)) return "the test runner could not start";
  // Vitest's own count, and Node's. Every test left out counts as none.
  const vitest = /^\s*Tests\s+(.+)$/m.exec(out)?.[1];
  if (vitest !== undefined && !/\d+ (?:passed|failed)/.test(vitest)) return "every test in it was skipped";
  const ran = [...out.matchAll(/^(?:ℹ|#) tests (\d+)$/gm)].at(-1)?.[1];
  return ran === "0" ? "there was no test in it" : null;
}
