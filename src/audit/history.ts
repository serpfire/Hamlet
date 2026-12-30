// Who wrote each line that a later landing replaced.
import { spawn } from "node:child_process";
import { cleanEnv } from "../exec.ts";

export type Commit = Readonly<{ sha: string; at: number; task: string | null; /** Lines put in and taken out. */ lines: number; /** Lines of the app it took out or replaced, but for empty and moved ones. */ out: number; /** Of those, how many each earlier commit had written, by its sha. */ wrote: Readonly<Record<string, number>> }>;
type Hunk = { at: number; gone: number; come: number; was: string[]; is: string[] };

/** The app itself: no test, page of words, plan or list of packages. */
export const isApp = (file: string): boolean => !/(^|\/)(tests?|__tests__|e2e|docs|plans|\.claude|mockups?)\/|(^|\/)test_|\.(test|spec)\.|\.md$|\.json$|\.lock$/.test(file);

/** Notes on the commit whose lines it took out, and gives who wrote each line of the file now. A line that is only moved or indented
    anew was not replaced: it stays with who wrote it. */
function replaced(c: { sha: string; out: number; wrote: Record<string, number> }, own: (string | null)[], hunks: readonly Hunk[]): (string | null)[] {
  // From the last piece up, so that the line numbers of the ones above still hold.
  for (const h of hunks.toReversed()) {
    const start = h.gone > 0 ? h.at - 1 : h.at, was = h.was.map((l) => l.trim()), is = h.is.map((l) => l.trim()), stays = new Set(is);
    while (own.length < start + h.gone) own.push(null);
    const had = own.slice(start, start + h.gone), moved = new Map(was.map((line, i) => [line, had[i]] as const).filter(([line]) => line !== ""));
    own.splice(start, h.gone, ...Array.from({ length: h.come }, (_, i) => (moved.has(is[i]) ? moved.get(is[i])! : c.sha)));
    was.forEach((line, i) => {
      if (line === "" || stays.has(line)) return;
      c.out += 1;
      const sha = had[i] ?? null;
      if (sha !== null) c.wrote[sha] = (c.wrote[sha] ?? 0) + 1;
    });
  }
  return own;
}

/** A file's name on a line of the diff, which Git puts in quotes when it holds one. */
const named = (text: string): string => { const t = text.replace(/\t$/, ""); return t.startsWith('"') ? t.slice(1, -1).replace(/\\(.)/g, "$1") : t; };

/** Its lines, cut at a line feed alone: a file may hold other signs that some readers take for the end of a line. */
async function* linesOf(out: NodeJS.ReadableStream): AsyncGenerator<string> {
  let rest = "";
  for await (const chunk of out.setEncoding("utf8")) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
  if (rest !== "") yield rest;
}

/** Every commit on `ref` from one moment up to another, the oldest first. */
export async function history(repo: string, ref: string, from: number, to: number): Promise<Commit[]> {
  const seconds = (ms: number): string => `@${Math.floor(ms / 1000)}`;
  const git = spawn("git", ["--no-optional-locks", "-c", "core.quotepath=off", "log", "--reverse", "--first-parent", "-m", `--since-as-filter=${seconds(from)}`, `--until=${seconds(to)}`, "--no-ext-diff", "--no-textconv", "--no-color", "-M", "-U0", "--src-prefix=a/", "--dst-prefix=b/", "--format=%x01%H%x1f%ct%x1f%(trailers:key=Task,valueonly,separator=%x2C)", ref, "--"], { cwd: repo, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
  let wrong = "";
  git.stderr.on("data", (d) => { wrong += d; });
  const over = new Promise<number | null>((resolve, reject) => (git.on("error", reject), git.on("close", resolve)));
  // Waited for at the end. Until then a Git that cannot start must not end the whole audit.
  over.catch(() => {});
  const commits: { sha: string; at: number; task: string | null; lines: number; out: number; wrote: Record<string, number> }[] = [], owners = new Map<string, (string | null)[]>();
  let old: string | null = null, file: string | null = null, hunks: Hunk[] = [], left = [0, 0];

  const close = (): void => {
    const c = commits.at(-1);
    const own = old === null ? undefined : owners.get(old);
    if (old !== null && old !== file) owners.delete(old);
    const at = file ?? old;
    if (c && at !== null) {
      c.lines += hunks.reduce((n, h) => n + h.gone + h.come, 0);
      if (isApp(at)) { const now = replaced(c, own ?? [], hunks); if (file !== null) owners.set(file, now); }
    }
    [old, file, hunks] = [null, null, []];
  };
  for await (const l of linesOf(git.stdout)) {
    if (left[0] + left[1] > 0 && (l[0] === "-" || l[0] === "+")) {
      const h = hunks.at(-1)!, side = l[0] === "-" ? 0 : 1;
      (side === 0 ? h.was : h.is).push(l.slice(1));
      left[side] -= 1;
    } else if (l[0] === "\x01") {
      close();
      const [sha, at, task] = l.slice(1).split("\x1f");
      commits.push({ sha, at: Number(at) * 1000, task: task?.trim() || null, lines: 0, out: 0, wrote: {} });
    } else if (l.startsWith("diff --git ")) close();
    else if (l.startsWith("rename from ")) old = named(l.slice(12));
    else if (l.startsWith("rename to ")) file = named(l.slice(10));
    else if (/^--- "?a\//.test(l)) old = named(l.slice(4)).slice(2);
    else if (/^\+\+\+ "?b\//.test(l)) file = named(l.slice(4)).slice(2);
    else if (l.startsWith("@@")) {
      const [, at, gone, come] = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(l)!;
      hunks.push({ at: Number(at), gone: Number(gone ?? 1), come: Number(come ?? 1), was: [], is: [] });
      left = [hunks.at(-1)!.gone, hunks.at(-1)!.come];
    }
  }
  close();
  const code = await over;
  if (code !== 0) throw new Error(`git log of ${ref} ended with ${code}: ${wrong.trim().slice(-500)}`);
  return commits;
}
