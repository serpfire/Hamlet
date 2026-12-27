// GitHub that answers from a list, and a land queue beside it, for the tests of pull requests.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { callTool, makeTools } from "../src/control.ts";
import type { Learning } from "../src/learn.ts";
import type { Plans } from "../src/plans.ts";
import type { Exec } from "../src/sources.ts";
import { rig } from "./queue-rig.ts";

export const pull = (number: number, more: object = {}) => ({ number, title: `Pull ${number}`, body: "", url: `https://github.com/o/r/pull/${number}`, state: "OPEN", isDraft: false, author: { login: "someone" }, changedFiles: 2, mergeable: "MERGEABLE", ...more });
export type Pull = ReturnType<typeof pull>;

/** GitHub with these pull requests, of which some cannot be closed. */
export function github(pulls: Pull[], stuck: readonly number[] = []) {
  const calls: string[] = [], closed = new Map<number, string>();
  const exec: Exec = async (command, args) => {
    assert.equal(command, "gh");
    calls.push(args.join(" "));
    const now = pulls.map((p) => (closed.has(p.number) ? { ...p, state: "CLOSED" } : p)), one = now.find((p) => p.number === Number(args[2]));
    if (args[1] === "list") return JSON.stringify(now.filter((p) => p.state === "OPEN"));
    if (args[1] === "view") return JSON.stringify(one);
    assert.equal(args[1], "close");
    if (stuck.includes(one!.number)) throw new Error("GitHub is down");
    closed.set(one!.number, args[4]);
    return "";
  };
  return { calls, closed, exec };
}
export const SETTINGS = () => ({ sources: ["pull"], quickChecks: ["node -e 1"] });
export type Shown = Readonly<{ id: string; state: string; detail: string; taken: boolean; commits: string[]; empty: boolean; bot: boolean; changed: boolean }>;
export const shown = async (h: { sources: { list(): Promise<object[]> } }): Promise<Map<string, Shown>> => new Map(((await h.sources.list()) as { items: Shown[] }[])[0].items.map((i) => [i.id, i]));

export function set(t: TestContext, pulls: Pull[], script: Parameters<typeof rig>[3] = {}, stuck: readonly number[] = []) {
  const r = rig(t, SETTINGS, { "x.txt": "0" }, script), gh = github(pulls, stuck), h = r.boot(":memory:", gh.exec);
  const tools = makeTools(h.engine, h.queue, h.repo.project, {} as Plans, {} as Learning, undefined, h.sources);
  return { r, gh, h, owner: (tool: string, args: object) => callTool(tools, tool, args, "owner"), lead: (tool: string, args: object) => callTool(tools, tool, args, "orchestrator") };
}
