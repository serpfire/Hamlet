// Long answers of a tool, given in parts. A session keeps only the start of an answer that is too long, and nothing in it says what is
// missing. So each part says how much there is in all and how to get the next. A list is cut between its items, and each part of it is a
// list of its own. The rest is kept in memory only: after a restart, or once newer long answers have come, the tool is asked again.
import { Refused } from "./engine.ts";

/** The most letters of one part. Claude Code takes about 25,000 tokens, and dense text holds as few as 2 letters in one. */
export const PART = 40_000;
const KEPT = 12;

type Answer = Readonly<{ tool: string; parts: readonly string[]; total: string }>;

/** Joins what fits in one part. One item that is longer than a part stands alone and is cut like text. */
function gathered(items: readonly string[], most: number): string[][] {
  const parts: string[][] = [];
  let size = Infinity;
  for (const item of items) {
    if (size + item.length + 1 > most) (parts.push([]), size = 2);
    parts.at(-1)!.push(item);
    size += item.length + 1;
  }
  return parts;
}

/** Text cut at its line ends where it has any in the last half of a part. */
function cut(text: string, most: number): string[] {
  const parts: string[] = [];
  for (let from = 0; from < text.length;) {
    const end = text.lastIndexOf("\n", from + most - 1), to = from + most >= text.length ? text.length : end > from + most / 2 ? end + 1 : from + most;
    // Never between the two halves of one letter, such as an emoji.
    const whole = to < text.length && /[\ud800-\udbff]/.test(text[to - 1]) ? to - 1 : to;
    parts.push(text.slice(from, whole));
    from = whole;
  }
  return parts;
}

export class Pages {
  private readonly most: number;
  private readonly kept = new Map<string, Answer>();
  private n = 0;

  constructor(most = PART) {
    this.most = most;
  }

  /** What a tool gave, as its caller is to read it: whole when it is short. */
  first(tool: string, result: unknown): string {
    const text = typeof result === "string" ? result : JSON.stringify(result ?? "done");
    if (text.length <= this.most) return text;
    const items = Array.isArray(result) ? result.map((x) => JSON.stringify(x) ?? "null") : null, whole = items !== null && items.every((i) => i.length + 2 <= this.most);
    const lists = whole ? gathered(items, this.most) : [], starts = lists.map((_, i) => lists.slice(0, i).reduce((sum, l) => sum + l.length, 1));
    const parts = whole ? lists.map((l, i) => `Items ${starts[i]} to ${starts[i] + l.length - 1}:\n[${l.join(",")}]`) : cut(text, this.most);
    const id = `${tool}-${(this.n += 1)}`;
    this.kept.set(id, { tool, parts, total: whole ? `${items.length} items` : `${text.length} characters` });
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!);
    return this.part(id, 1);
  }

  /** One part of a long answer, by the name the first part gave it. */
  part(id: string, n: number): string {
    const answer = this.kept.get(id);
    if (!answer) throw new Refused([`${id} is not kept any more, or never was: ask the tool again`]);
    const { parts, total } = answer;
    if (!Number.isSafeInteger(n) || n < 1 || n > parts.length) throw new Refused([`${id} has parts 1 to ${parts.length}`]);
    return `(part ${n} of ${parts.length}, ${total} in all. ${n < parts.length ? `The next: next_part with answer ${id} and part ${n + 1}` : "This is the last"})\n${parts[n - 1]}`;
  }
}
