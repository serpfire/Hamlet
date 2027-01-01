// What each agent is told, from a plain file of its own in agents/, so that changing it takes no code. A project adds to one with a file
// of the same name in agents/ beside its harness.json. Both are read each time they are used. What an agent may do is not decided here:
// code and the sandbox hold it to that, whatever these files say.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "./project.ts";

/** Each file, and the marks in it that code fills in. */
const MARKS = {
  orchestrator: ["orchestrator_decides", "owner_decides", "code_rules"],
  builder: ["how_to_search", "code_rules"],
  "screen-builder": [],
  reviewer: ["focus", "code_rules", "how_to_search", "allowed_checks", "one_line_summary", "what_people_would_see", "written_by_hamlet", "asked_of_this_one"],
  "screen-reviewer": ["focus", "one_line_summary"],
  "plan-reader": ["most_problems", "how_to_search"],
  "idea-finder": ["measures", "parts"],
  "code-rules": [],
} as const;
export type Agent = keyof typeof MARKS;
export type Values = Readonly<Record<string, string>>;

const OWN = join(import.meta.dirname, "..", "agents"), MARK = /\{\{([a-z_]+)\}\}/g;
/** The note at the top of a file is for whoever edits it, and no agent sees it. */
const bare = (text: string): string => text.replace(/\r\n/g, "\n").replace(/^\s*<!--[\s\S]*?-->/, "").trim();

/** What is wrong with a file's text, each in words for whoever edited it. */
export function wrong(name: Agent, text: string): string[] {
  const wanted: readonly string[] = MARKS[name], found = [...text.matchAll(MARK)].map((m) => m[1]);
  return [
    ...(text === "" ? ["it is empty"] : []),
    ...wanted.filter((m) => !found.includes(m)).map((m) => `{{${m}}} is gone: put it back, since Hamlet fills it in`),
    ...[...new Set(found)].filter((m) => !wanted.includes(m)).map((m) => `{{${m}}} is not a mark that Hamlet can fill in`),
  ];
}

/** One file as it stands now, or a fault in words. A project need not have one, and is then given no text. */
function read(at: string, name: Agent, ours: boolean): string {
  if (!ours && !existsSync(at)) return "";
  const text = bare(readFileSync(at, "utf8")), faults = ours ? wrong(name, text) : [];
  if (faults.length > 0) throw new Error(faults.join("; "));
  return text;
}

const last = new Map<string, string>(), told = new Map<string, string>();
/** The same, for an agent about to be told it. A file that broke while Hamlet runs stops nothing: that is said once, and the text from
    before is used until it is mended. The start has read each of them, so there is always one from before. */
function kept(at: string, name: Agent, ours: boolean): string {
  try {
    const text = read(at, name, ours);
    last.set(at, text), told.delete(at);
    return text;
  } catch (error) {
    const before = last.get(at) ?? (ours ? undefined : ""), why = `${at}: ${(error as Error).message}`;
    if (before === undefined) throw new Error(why);
    if (told.get(at) !== why) (told.set(at, why), console.error(`${why}. The text from before is used until this is mended.`));
    return before;
  }
}

/** Every fault in the files, for the start to stop on. A file of a project under a name no agent has would else be passed over in silence. */
export function agentProblems(project: Pick<Project, "agents"> & { told?: string }, own = project.told ?? OWN): string[] {
  const names = Object.keys(MARKS) as Agent[], known = [...names.map((n) => `${n}.md`), "README.md"];
  const files = names.flatMap((name) => [{ name, at: join(own, `${name}.md`), ours: true }, { name, at: join(project.agents, `${name}.md`), ours: false }]);
  const faults = files.flatMap(({ name, at, ours }) => {
    try {
      last.set(at, read(at, name, ours));
      return [];
    } catch (error) {
      return [`${at}: ${(error as Error).message}`];
    }
  });
  const added = existsSync(project.agents) ? readdirSync(project.agents).filter((f) => !f.startsWith(".")) : [];
  return [...faults, ...added.filter((f) => !known.includes(f)).map((f) => `${join(project.agents, f)}: no agent has that name. Use one of ${names.map((n) => `${n}.md`).join(", ")}`)];
}

/** What an agent is told: Hamlet's own text with its marks filled in, `more` that depends on the moment, then what the project adds. A mark that stands on a line of its own
    takes that line with it when there is nothing to say. What is filled in, and what a project adds, is never searched for marks. */
export function instructions(name: Agent, project: Pick<Project, "agents"> & { told?: string }, values: Values = {}, more = "", own = project.told ?? OWN): string {
  const text = kept(join(own, `${name}.md`), name, true).split("\n").filter((l) => { const alone = /^\{\{([a-z_]+)\}\}$/.exec(l); return alone === null || values[alone[1]] !== ""; }).join("\n")
    .replace(MARK, (_, mark: string) => { if (values[mark] === undefined) throw new Error(`nothing was given for {{${mark}}} in ${name}.md`); return values[mark]; });
  const added = kept(join(project.agents, `${name}.md`), name, false);
  if (added === "") return `${text}${more}`;
  return name === "code-rules" ? `${text}\n- This project adds the rules below. Where one differs from a rule above, it goes first.\n${added}` : `${text}${more}\n\nThis project adds the following. Where it differs from what stands above, it goes first:\n${added}`;
}
