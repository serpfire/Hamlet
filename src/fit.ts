// Tries a plan against the code before any of it starts, so a check that cannot run or a folder that is not there is found
// by the planner and not by an agent halfway through. It reads main and runs nothing.
import { pathsOverlap, type TaskPlan } from "./plan.ts";
import { commandWords } from "./project.ts";
import { testOf } from "./proofs.ts";
import type { Repo } from "./repo.ts";

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const under = (folder: string, path: string): string => `${folder}${path}`.replace(/(^|\/)\.\//g, "$1");

/** The folder a check works in, the npm script it runs and the files it names. */
function parts(command: string): Readonly<{ folder: string; script: string | null; names: readonly string[] }> {
  const words = commandWords(command), at = words.indexOf("--prefix");
  const folder = at > 0 ? `${words[at + 1].replace(/\/$/, "")}/` : "";
  const rest = words.filter((_, i) => i !== at && (at < 0 || i !== at + 1));
  const npm = rest.indexOf("npm"), verb = npm >= 0 ? rest[npm + 1] : null;
  const script = verb === "run" || verb === "run-script" ? rest[npm + 2] ?? null : verb === "test" || verb === "t" ? "test" : null;
  const file = rest[0] === "node" ? rest.slice(1).filter((w) => /\.[cm]?[jt]s$/.test(w)) : rest.filter((w) => TEST_FILE.test(w));
  return { folder, script, names: file.filter((w) => !w.startsWith("/") && !w.includes("*")) };
}

/** What in these tasks does not fit the code on main. `others` is what the rest of the swarm may make. */
export async function misfits(repo: Repo, tasks: readonly TaskPlan[], others: readonly string[] = []): Promise<string[]> {
  const files = new Set(await repo.onMain()), roots = new Set([...files].filter((f) => f.includes("/")).map((f) => f.split("/")[0]));
  const made = [...others, ...tasks.flatMap((t) => t.files)].filter((f) => f !== "**");
  const there = (path: string): boolean => files.has(path) || made.some((m) => pathsOverlap(m, path));
  const packages = new Map<string, Readonly<Record<string, string>> | null>();
  const scripts = async (folder: string): Promise<Readonly<Record<string, string>> | null> => {
    const file = `${folder}package.json`;
    if (!packages.has(file)) packages.set(file, files.has(file) ? JSON.parse((await repo.doc(file)).text).scripts ?? {} : null);
    return packages.get(file)!;
  };
  const found: string[] = [];
  for (const t of tasks) {
    for (const f of t.files) if (f !== "**" && f.includes("/") && !roots.has(f.split("/")[0])) found.push(`${t.key}: main has no folder ${f.split("/")[0]}, which ${f} is in`);
    for (const check of t.checks) {
      const alone = testOf(repo.project, check), { folder, script, names } = alone === null ? parts(check) : { folder: "", script: null, names: [alone] };
      if (script !== null) {
        const has = await scripts(folder);
        // A task that may change the package file may be the one that adds the script.
        if (has === null || (!(script in has) && !made.some((m) => pathsOverlap(m, `${folder}package.json`)))) found.push(`${t.key}: "${check}" cannot run: ${has === null ? `there is no ${folder}package.json` : `${folder}package.json has no script ${script}`}`);
      }
      // npx may run at the root or in the folder, so a name is looked for in both.
      for (const name of names) if (!there(under(folder, name)) && !there(under("", name))) found.push(`${t.key}: "${check}" names ${name}, which main does not have and no task may make: add it to the task's files, or name the right one`);
    }
  }
  return [...new Set(found)];
}
