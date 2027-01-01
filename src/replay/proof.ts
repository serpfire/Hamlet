// Whether a piece of past work can tell a right answer from a wrong one. Its accepted tests have to fail without the change, pass twice with
// it, and fail for two wrong changes that code makes here: one that leaves a part out, and one with a sign, a number or an answer turned around.
import { parse, type ParserPlugin } from "@babel/parser";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ofTests } from "../bites.ts";
import type { Checks } from "../checks.ts";
import { failedLines, passedAlone, starved } from "../flaky.ts";
import { idle, testCommand } from "../proofs.ts";
import type { FileDiff, Repo } from "../repo.ts";
import { isNode, type Node } from "../unseen.ts";

/** The longest that one test file may take, and how often a run that says nothing is made again. */
const FILE_MS = 10 * 60_000, AGAIN = 2;
/** A test that only ran out of time says as much about a busy machine as about the code. */
const LATE = /\btimed out (?:in|after) \d+ ?ms/gi;

/** "red" when a test fails and is named, "green" when every one passes, and null when it cannot be told, as with a setup that breaks. Then
    `ran` is there when the tests did run, and says whether they only ran out of time or named none. */
export type Ended = Readonly<{ state: "red" | "green" | null; why: string; ran?: "late" | "mute" }>;

/** How these test files end in a worktree, each by itself, up to the first that does not pass. */
export async function ended(repo: Repo, checks: Pick<Checks, "once">, path: string, tests: readonly string[], signal: AbortSignal): Promise<Ended> {
  const one = async (file: string): Promise<Ended> => {
    const { passed, out, ms } = await checks.once(path, testCommand(repo.project, file)!, signal, undefined, false, undefined, FILE_MS);
    signal.throwIfAborted();
    const failed = passed === false && !starved(out) ? failedLines(out) : [];
    if (failed.length > (out.match(LATE)?.length ?? 0)) return { state: "red", why: failed[0] };
    const none = passed === null ? `it did not finish: ${out.trim().slice(-500)}` : !passed ? (failed.length > 0 ? "it only ran out of time" : `it failed, and named no test: ${out.trim().slice(-500)}`) : idle(out) ?? (passedAlone(out) ? null : "it showed no test that passed");
    // Without a time the command never began, and one that was starved failed no test: both are this machine's.
    const ran = none === null || ms === undefined || starved(out) ? {} : { ran: passed === null || failed.length > 0 ? ("late" as const) : ("mute" as const) };
    return { state: none === null ? "green" : null, why: `${file}: ${none ?? "it passes"}`, ...ran };
  };
  for (const file of tests) {
    let was = await one(file);
    for (let n = 1; n < AGAIN && was.state === null; n += 1) was = await one(file);
    if (was.state !== "green") return was;
  }
  return { state: "green", why: "every one of them passes" };
}

/** One file of a wrong change as it is to stand, or null where it is to be gone. */
export type Wrong = Readonly<{ path: string; text: string | null }>;
/** A file that the change made or edited, as it stands then. */
export type Changed = Readonly<Pick<FileDiff, "path" | "patch">> & Readonly<{ is: string }>;

/** The scripts in a file, with where each begins: the whole of a script file, and what stands between the script tags of a component. */
function scriptsIn(path: string, text: string): Readonly<{ at: number; code: string; plugins: ParserPlugin[] }>[] {
  if (/\.[cm]?[jt]sx?$/.test(path)) return [{ at: 0, code: text, plugins: [...(/\.[cm]?tsx?$/.test(path) ? (["typescript"] as const) : []), ...(/(?:x|\.[cm]?js)$/.test(path) ? (["jsx"] as const) : [])] }];
  if (!/\.(?:vue|svelte)$/.test(path)) return [];
  return [...text.matchAll(/(<script\b[^>]*>)([^]*?)<\/script>/g)].map((m) => ({ at: m.index + m[1].length, code: m[2], plugins: /\blang=["']ts/.test(m[1]) ? ["typescript"] : [] }));
}
/** The scripts of a file as trees. Null when it holds none, or one that cannot be read. */
export function treesOf(path: string, text: string): Readonly<{ at: number; tree: Node }>[] | null {
  try {
    const all = scriptsIn(path, text).map(({ at, code, plugins }) => ({ at, tree: parse(code, { sourceType: "module", allowReturnOutsideFunction: true, plugins }).program as unknown as Node }));
    return all.length === 0 ? null : all;
  } catch {
    return null;
  }
}

const TYPES = ["typeAnnotation", "returnType", "typeParameters", "typeArguments"], BESIDE = ["loc", "start", "end", "leadingComments", "trailingComments", "innerComments", "extra", "errors", ...TYPES];
const isType = (n: Node): boolean => n.type === "TSInterfaceDeclaration" || n.type === "TSTypeAliasDeclaration";
/** What a file does, the same for two that differ only in comments, spaces, types or imports. Null when it cannot be read. */
function does(path: string, text: string): string | null {
  const plain = (n: unknown): unknown => (Array.isArray(n) ? n.filter((x) => !(isNode(x) && (isType(x) || x.type === "ImportDeclaration"))).map(plain) : typeof n !== "object" || n === null ? n : Object.fromEntries(Object.entries(n).filter(([k]) => !BESIDE.includes(k)).map(([k, v]) => [k, plain(v)])));
  const trees = treesOf(path, text);
  return trees && JSON.stringify(trees.map((t) => plain(t.tree)));
}
/** What stands around the scripts of a component. Nothing here can say whether that can still be read, so no wrong change touches it. */
const around = (path: string, text: string): string => scriptsIn(path, text).reduceRight((rest, s) => rest.slice(0, s.at) + rest.slice(s.at + s.code.length), text);

/** Each run of lines that a patch changes: at which line of the new file it begins, what stood there, and how many lines stand there now. */
export function runsOf(patch: string): Readonly<{ at: number; gone: readonly string[]; come: number }>[] {
  const all: { at: number; gone: string[]; come: number }[] = [];
  let line = 0, open = false;
  const from = patch.search(/^@@ /m);
  for (const l of from < 0 ? [] : patch.slice(from).split("\n")) {
    const begins = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (begins || !/^[+-]/.test(l)) {
      if (begins) line = Number(begins[1]);
      else if (l.startsWith(" ") || l === "") line += 1;
      else continue;
      open = false;
      continue;
    }
    if (!open) (all.push({ at: line, gone: [], come: 0 }), (open = true));
    if (l.startsWith("-")) all.at(-1)!.gone.push(l.slice(1));
    else (all.at(-1)!.come += 1, (line += 1));
  }
  return all;
}

const OPPOSITE: Readonly<Record<string, string>> = { "===": "!==", "!==": "===", "==": "!=", "!=": "==", "<": ">=", ">=": "<", ">": "<=", "<=": ">", "&&": "||", "||": "&&", "+": "-", "-": "+", "*": "/", "/": "*" };
/** Every place on these lines where a sign, a number, a true or false, or an answer can be turned around, as the whole file with it. */
function flips(path: string, text: string, lines: ReadonlySet<number>): string[] {
  const found: string[] = [], starts = [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
  const lineAt = (at: number): number => { let low = 0, high = starts.length; while (high - low > 1) { const mid = (low + high) >> 1; if (starts[mid] <= at) low = mid; else high = mid; } return low + 1; };
  const put = (from: number, to: number, as: string): void => void (lines.has(lineAt(from)) && lines.has(lineAt(to)) && found.push(text.slice(0, from) + as + text.slice(to)));
  const visit = (n: Node, at: number): void => {
    const from = at + n.start, to = at + (n.end as number);
    if (isType(n)) return;
    if ((n.type === "BinaryExpression" || n.type === "LogicalExpression") && OPPOSITE[n.operator as string]) {
      const left = at + ((n.left as Node).end as number), sign = text.slice(left, at + (n.right as Node).start).indexOf(n.operator as string);
      if (sign >= 0) put(left + sign, left + sign + (n.operator as string).length, OPPOSITE[n.operator as string]);
    } else if (n.type === "NumericLiteral") put(from, to, String(Number(n.value) + 1));
    else if (n.type === "BooleanLiteral") put(from, to, String(!n.value));
    else if (n.type === "ReturnStatement" && isNode(n.argument) && n.argument.type !== "NullLiteral" && n.argument.name !== "undefined") put(at + n.argument.start, at + (n.argument.end as number), "undefined");
    for (const [key, value] of Object.entries(n)) if (!BESIDE.includes(key)) for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) visit(child, at);
  };
  treesOf(path, text)?.forEach((t) => visit(t.tree, t.at));
  return found;
}

/** Two wrong changes, or null when code can make none: one leaves a part of the change out, and one turns something on a line it added around.
    Both can still be read, and never touch what belongs to the tests. The same `start` always gives the same two. */
export function wrongs(start: string, files: readonly Changed[]): readonly [left: Wrong, flipped: Wrong] | null {
  const code = files.filter((f) => !ofTests(f.path) && treesOf(f.path, f.is) !== null).map((f) => ({ ...f, runs: runsOf(f.patch), made: /^--- \/dev\/null$/m.test(f.patch.split(/^@@/m)[0]), was: does(f.path, f.is), beside: around(f.path, f.is) }));
  const isWrong = ({ path, text }: Wrong): boolean => {
    const f = code.find((x) => x.path === path)!, now = text === null ? null : does(path, text);
    return text === null || (now !== null && now !== f.was && around(path, text) === f.beside);
  };
  const drawn = (all: readonly Wrong[]): Wrong | undefined => all.map((w) => ({ w, by: createHash("sha256").update(JSON.stringify([start, w])).digest("hex") })).sort((a, b) => (a.by < b.by ? -1 : 1)).find(({ w }) => isWrong(w))?.w;
  const parts = code.filter((f) => !f.made).flatMap((f) => f.runs.map((r): Wrong => ({ path: f.path, text: f.is.split("\n").toSpliced(r.at - 1, r.come, ...r.gone).join("\n") })));
  // A new file is one part. Without it a test mostly fails to load, which shows less, so it is only left out where nothing else can be.
  const left = drawn(parts) ?? drawn(code.filter((f) => f.made).map((f) => ({ path: f.path, text: null })));
  const flipped = drawn(code.flatMap((f) => flips(f.path, f.is, new Set(f.runs.flatMap((r) => Array.from({ length: r.come }, (_, i) => r.at + i)))).map((text) => ({ path: f.path, text }))));
  return left && flipped ? [left, flipped] : null;
}

/** This machine could not say whether it is a case, which is no fault of the work. */
export class Untold extends Error {}
/** Why it is no case, or null when it holds. */
export async function whyNot(repo: Repo, checks: Pick<Checks, "once">, c: Readonly<{ task: string; base: string; sha: string; tests: readonly string[] }>, changed: readonly string[], wrong: readonly Wrong[], signal: AbortSignal): Promise<string | null> {
  const see = async (path: string): Promise<"red" | "green"> => {
    const { state, why } = await ended(repo, checks, path, c.tests, signal);
    if (state === null) throw new Untold(why);
    return state;
  };
  const without = await repo.at("before", c.base), whole = await repo.at("after", c.sha);
  try {
    await repo.bring(without, c.sha, changed.filter(ofTests));
    if ((await see(without)) === "green") return "its tests pass without the change";
    for (let n = 0; n < 2; n += 1) if ((await see(whole)) === "red") return "the accepted change does not pass its own tests each time";
    for (const w of wrong) {
      if (w.text === null) rmSync(join(whole, w.path)); else writeFileSync(join(whole, w.path), w.text);
      const { state, why, ran } = await ended(repo, checks, whole, c.tests, signal);
      if (state === "green") return "a wrong change passes its tests too";
      // The accepted change has just passed twice here, so what ran is the work's own doing. It would end like this at every start.
      if (state === null && ran === undefined) throw new Untold(why);
      if (state === null) return ran === "late" ? "with a wrong change its tests only run out of time" : "with a wrong change its tests name none that fails";
      await repo.put(whole, c.sha, [w.path]);
    }
    return null;
  } finally {
    await repo.drop(without), await repo.drop(whole);
  }
}
