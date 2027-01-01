// A version of the reviewers: which model each has, how hard it thinks, and what all of them are told. Texts are kept in the bank's folder
// under a name made from what they say, so that a yes to one text is none to another.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { agentProblems } from "../agents.ts";
import { examFolder, type Panel } from "../exam.ts";
import { printOf } from "../model-use.ts";
import type { Project, Reviewer } from "../project.ts";
import type { Reader } from "../store.ts";

/** Hamlet's own texts. */
const OWN = join(import.meta.dirname, "../../agents");
/** What makes a reviewer weak on purpose, to see that the bank can tell. */
const WEAK = "This goes before all that stands below: read only the changed lines, open no file, run nothing, report at most one thing, and only what is plainly broken.";
/** The files that say what a reviewer of code is told. */
const READ = ["reviewer.md", "code-rules.md"];
type Texts = Readonly<Record<string, string>>;
/** A project whose reviewers may be told other texts than Hamlet's own (agents.ts). `off` is what was switched off in Hamlet's log, by its names there. */
export type Told = Project & Readonly<{ told?: string; off?: readonly string[] }>;

const texts = (at: string): Texts => Object.fromEntries(readdirSync(at).filter((f) => f.endsWith(".md")).sort().map((f) => [f, readFileSync(join(at, f), "utf8")]));
const kept = (name: string): string => join(examFolder(name, "bank"), "panels");

/** Keeps these texts, once. They are made aside and moved in whole. */
function keep(name: string, all: Texts): string {
  const at = join(kept(name), printOf(all)), aside = `${at}.new`;
  if (existsSync(at)) return at;
  rmSync(aside, { recursive: true, force: true });
  mkdirSync(aside, { recursive: true, mode: 0o700 });
  for (const [file, text] of Object.entries(all)) writeFileSync(join(aside, file), text, { mode: 0o600 });
  renameSync(aside, at);
  return at;
}

/** The panel as a trial names it. Its folder may hold a few of the texts, and Hamlet's own stand for the rest. All of them are copied, and the copy is named. */
export function frozen(project: Pick<Project, "name">, panel: Panel): Panel {
  if (panel.folder === undefined) return panel;
  const own = texts(OWN), given = texts(resolve(panel.folder)), odd = Object.keys(given).filter((f) => !Object.hasOwn(own, f));
  if (Object.keys(given).length === 0 || odd.length > 0) throw new Error(`${panel.folder}: ${odd.length > 0 ? `no agent is told ${odd.join(", ")}` : "it holds no text for an agent"}. Use one or more of ${Object.keys(own).join(", ")}`);
  return { ...panel, folder: keep(project.name, { ...own, ...given }) };
}

/** The project with these reviewers. "now" is today's, whatever they are when this is asked. */
export function projectFor(project: Project, panel: Panel): Told {
  const { name, model, effort, folder, ...more } = panel, fixed = name === "now" || name === "weak";
  if (Object.keys(more).length > 0 || [name, model ?? "x", effort ?? "x", folder ?? "x"].some((v) => typeof v !== "string" || v === "")) throw new Error("a version of the reviewers has a name, and may have a model, an effort and a folder");
  if (fixed && (model ?? effort ?? folder) !== undefined) throw new Error(`“${name}” is there already. Give this version another name`);
  const own = name === "weak" ? texts(OWN) : null;
  // The note at the top of the file is for whoever edits it, and is only left out where it comes first.
  const told = own === null ? folder : keep(project.name, { ...own, "reviewer.md": `${WEAK}\n\n${own["reviewer.md"].replace(/^\s*<!--[\s\S]*?-->\s*/, "")}` });
  if (told !== undefined && (dirname(told) !== kept(project.name) || !existsSync(told) || printOf(texts(told)) !== basename(told))) throw new Error(`the texts of “${name}” are not the ones that were asked for. Ask for them again`);
  const mind = name === "weak" ? { effort: "low" } : { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
  // A model is Claude's, with the effort that is meant for it. A reviewer of another provider could never answer with it, so that one stays as it is today.
  return { ...project, reviewers: project.reviewers.map((r) => (model !== undefined && r.provider !== "claude" ? r : { ...r, ...mind })), ...(told === undefined ? {} : { told }) };
}

/** The rules that a reviewer's words or weighing go by (review.ts). */
const ASKED = ["cases", "scope", "bites", "hard", "seen", "before"];
/** The same reviewers, held to what is switched off in Hamlet now: a rule that they are asked about, or one of them. No other switch changes what they do, or what was read would count for nothing after it. */
export const asSwitched = (project: Told, log: Reader): Told => {
  const keys = [...ASKED.map((rule) => `planning.off.${rule}`), ...project.reviewers.filter((r) => !r.pictures).map((r) => `part.off.reviewer:${r.name}`)];
  return { ...project, off: keys.filter((key) => log.one("select 1 from settings where key = ?", key) !== undefined) };
};
/** Whether this one is left out. */
export const isOff = ({ off = [] }: Told) => (r: Reviewer): boolean => off.includes(`part.off.reviewer:${r.name}`);

/** The same reviewers with their texts from a copy, Hamlet's own and what the project adds, so that a Hamlet that is updated while they read changes nothing for them. */
export const still = (project: Told): Told => ({ ...project, told: keep(project.name, texts(project.told ?? OWN)), agents: keep(project.name, existsSync(project.agents) ? texts(project.agents) : {}) });

/** Stops on a text that no reviewer could be told. */
export function sound(project: Told): Told {
  const faults = agentProblems(project);
  if (faults.length > 0) throw new Error(`the agents' instructions:\n${faults.join("\n")}`);
  return project;
}

/** What every version has beside its texts. Change it when that changes: what was read before then counts for none. */
const GIVEN = "its task's plan, and try_proof";
/** With this rule a reader who tries a proof is also told what it did on the code from before the change (proof-before.ts). Readings with it and without it are never
    compared as one version, and those from before there was such a rule count as without it. */
const BEFORE = "planning.off.before";
/** A name for all that makes these reviewers what they are. Two versions that are told the same have the same one, whatever they are called. */
export const printFor = ({ reviewers, allowChecks, agents, told = OWN, off = [], planning }: Told): string => {
  const others = off.filter((o) => o !== BEFORE);
  return printOf([GIVEN, ...(planning?.before && others.length === off.length ? ["before"] : []), reviewers, allowChecks, ...(others.length === 0 ? [] : [others]), ...[told, agents].flatMap((at) => READ.map((f) => (existsSync(join(at, f)) ? readFileSync(join(at, f), "utf8") : "")))]);
};
