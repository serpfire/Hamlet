// What a project's own repo tells its agents: rules every agent gets in full, and skills it may open when its work calls
// for one. Both kinds of worker get them the same way, from the harness, so neither depends on what its CLI would load.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Project } from "./project.ts";

const MOST = 30_000;

/** A skill file's front matter, whose description may run over several lines. */
export function about(text: string): Readonly<{ name: string; what: string }> | null {
  const head = /^---\n([\s\S]*?)\n---/.exec(text)?.[1];
  if (head === undefined) return null;
  const field = (key: string): string => (new RegExp(`^${key}:[ \\t]*(?:[>|][-+]?)?[ \\t]*((?:.*)(?:\\n[ \\t]+.*)*)`, "m").exec(head)?.[1] ?? "").replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
  return field("name") === "" ? null : { name: field("name"), what: field("description") };
}

/** The part of a brief that comes from the repo, read from the agent's own worktree. A file that is not there is said, not passed over. */
export function guidesFor(project: Project, tree: string): string {
  const { rules, skills } = project.guides;
  const parts = rules.map((file) => {
    const at = join(tree, file);
    return existsSync(at) ? `## ${file}\n\n${readFileSync(at, "utf8").slice(0, MOST)}` : `## ${file}\n\nThis rule file is missing from the repo.`;
  });
  const listed = skills.map((given) => {
    const at = join(tree, given), file = existsSync(at) && statSync(at).isDirectory() ? `${given}/SKILL.md` : given;
    const found = existsSync(join(tree, file)) ? about(readFileSync(join(tree, file), "utf8")) : null;
    return found ? `- ${found.name}: ${found.what.slice(0, 500)} Open ${file}.` : `- ${given} is missing from the repo or has no name.`;
  });
  return [
    ...(parts.length > 0 ? [`# This project's rules\n\nThey say what good work is here, and you follow them for that. They were written for people and agents who do every step themselves. Here the harness does these, so leave them out and never stop for them: making worktrees or branches, review panels and their receipts, committing, pushing, landing, deploying and testing by deploying, tracker entries, and asking the owner outside the tools you were given.\n\n${parts.join("\n\n")}`] : []),
    ...(listed.length > 0 ? [`# Skills you can use\n\nWhen your task fits one, open its file and follow it before you start. Where a skill tells you to commit, land, deploy or start other agents, leave that out: the harness does it.\n\n${listed.join("\n")}`] : []),
  ].join("\n\n");
}
