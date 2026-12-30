// Tells whoever installed this that a newer version is out: what is new, and first what they have to do themselves. Once a day it reads
// the public changelog, the same file that is in the download, and says nothing about anyone. A copy without a CHANGELOG.md of its own
// was not installed from there, so it has no news, no switch and asks nothing.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Tools } from "./control.ts";
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";

const CODE = "https://github.com/serpfire/Hamlet", CHANGES = "https://raw.githubusercontent.com/serpfire/Hamlet/main/CHANGELOG.md";
const DAY = 86_400_000, FEW = 3, LONGEST = 200_000;
const OFF = "news.off", TEXT = "news.text", READ = "news.read", SKIPPED = "news.skipped", FIRST = "Before you update";

export type Part = Readonly<{ version: string; groups: Readonly<Record<string, readonly string[]>> }>;
/** What the card shows. `first` is what has to be done by hand, each with its version where there are several. */
export type Card = Readonly<{ version: string; have: string; first: readonly string[]; fresh: readonly string[]; more: number; all: string; help: string; command: string }>;

const older = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)), at = x.findIndex((n, i) => n !== (y[i] ?? 0));
  return at < 0 ? y.slice(x.length).some((n) => n > 0) : x[at] < (y[at] ?? 0);
};

/** One point of a list. Lines that were only wrapped are joined, and a command or a list in it stays as it was written. */
const point = (text: string): string => (/^[ \t]*(```|~~~|[-*] |\d+\. )/m.test(text) ? text.trimEnd() : text.split("\n").map((l) => l.trim()).filter(Boolean).join(" "));
const points = (text: string): string[] => text.split(/^- /m).slice(1).map(point);

/** The versions in a changelog that are out, the newest first. A part without a day is not out yet. */
export function released(text: string): Part[] {
  return text.split(/^## /m).slice(1).flatMap((part) => {
    const [, version, day] = /^(\d+(?:\.\d+)+) · (.+)$/m.exec(part.split("\n")[0]) ?? [];
    if (version === undefined || Number.isNaN(Date.parse(day))) return [];
    // A link in it starts from the changelog's own folder, which is not here.
    const [loose, ...groups] = part.replace(/\]\((?!https?:|#)([^)\s]{1,500})\)/g, (_, to) => `](${CODE}/blob/main/${to})`).split(/^\*\*(.+)\*\*\s*$/m);
    const lists = [["", loose], ...Array.from({ length: groups.length / 2 }, (_, i) => [groups[2 * i], groups[2 * i + 1]])].map(([name, text]) => ({ name, lines: points(text) })).filter((g) => g.lines.length > 0);
    return [{ version, groups: Object.fromEntries([...Map.groupBy(lists, (g) => g.name)].map(([name, some]) => [name, some.flatMap((g) => g.lines)])) }];
  }).sort((a, b) => (older(a.version, b.version) ? 1 : -1));
}

/** Words as one argument of a shell command. */
const quoted = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);

/** It names the public repository, so it also works in a fork and on a branch of someone's own, whose changes stay. It takes the very version
    that the card tells of: one that came out since may ask for something first. No editor opens for the words of a merge. */
export const updateCommand = (version: string, folder: string, settings: string, port: number, home = process.env.HARNESS_HOME): string =>
  `cd ${quoted(folder)} && git pull --no-rebase --no-edit ${CODE}.git v${version} && ${home ? `HARNESS_HOME=${quoted(resolve(home))} ` : ""}PORT=${port} ./start.sh ${quoted(resolve(settings))}`;

async function readPublic(signal: AbortSignal): Promise<string> {
  const answer = await fetch(CHANGES, { signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return answer.text();
}

export class News {
  private readonly store: Store;
  private readonly have: string;
  private readonly command: (version: string) => string;
  private readonly get: (signal: AbortSignal) => Promise<string>;
  private readonly ends = new AbortController();
  private known: readonly Part[];
  /** Why the last try did not work, or null. */
  failed: string | null = null;

  private constructor(store: Store, have: string, command: (version: string) => string, get: (signal: AbortSignal) => Promise<string>) {
    [this.store, this.have, this.command, this.get] = [store, have, command, get];
    this.known = released(store.setting(TEXT) ?? "");
  }

  /** Null where there is no changelog beside the code, or none of its versions is out. The version is read once: after an update, this program is still the old one until it starts again. */
  static of(store: Store, command: (version: string) => string, folder = dirname(import.meta.dirname), get = readPublic): News | null {
    const file = join(folder, "CHANGELOG.md"), mine = existsSync(file) ? released(readFileSync(file, "utf8"))[0] : undefined;
    return mine ? new News(store, mine.version, command, get) : null;
  }

  get on(): boolean {
    return this.store.setting(OFF) === null;
  }

  switch(on: boolean, by: string): void {
    if (on === this.on) return;
    this.store.tx(() => (this.store.set(OFF, on ? null : by), this.store.event("news.switched", "harness", { on, by })));
  }

  /** Reads the changelog when a day has passed since that last worked. True when what is known changed. */
  async look(): Promise<boolean> {
    const since = this.store.now() - Number(this.store.setting(READ) ?? 0);
    // Less than nothing has passed when the clock was ahead at the last read and is right again.
    if (!this.on || (since >= 0 && since < DAY)) return false;
    try {
      const text = await this.get(this.ends.signal);
      if (this.ends.signal.aborted) return false;
      const known = text.length > LONGEST ? [] : released(text);
      if (known.length === 0) throw new Error("what came back is not the changelog");
      const changed = text !== this.store.setting(TEXT);
      this.store.tx(() => (this.store.set(TEXT, text), this.store.set(READ, String(this.store.now()))));
      [this.known, this.failed] = [known, null];
      return changed;
    } catch (error) {
      if (this.ends.signal.aborted) return false;
      const why = (error as Error).message;
      // A computer that is offline would else say the same every hour.
      if (this.failed === null) console.error(`new versions could not be looked up, and that is tried again every hour: ${why}`);
      this.failed = why;
      return false;
    }
  }

  /** Lets go of a read that is under way: its answer would come after the store is closed. */
  stop(): void {
    this.ends.abort();
  }

  card(): Card | null {
    const newer = this.known.filter((p) => older(this.have, p.version)), newest = newer[0]?.version, skipped = this.store.setting(SKIPPED);
    if (!this.on || newest === undefined || (skipped !== null && !older(skipped, newest))) return null;
    const first = newer.flatMap((p) => (p.groups[FIRST] ?? []).map((l) => (newer.length > 1 ? `**${p.version}:** ${l}` : l)));
    const rest = newer.flatMap((p) => Object.entries(p.groups).filter(([name]) => name !== FIRST).flatMap(([, lines]) => lines));
    return { version: newest, have: this.have, first, fresh: rest.slice(0, FEW), more: Math.max(0, rest.length - FEW), all: `${CODE}/blob/main/CHANGELOG.md`, help: `${CODE}/blob/main/docs/7-problems.md#the-update-stopped`, command: this.command(newest) };
  }

  /** Puts the card away until a newer version is out. What the page showed is named, so one that came out meanwhile is not skipped unseen. */
  skip(version: string, by: string): void {
    if (this.card()?.version !== version) throw new Refused([`${version} is not the newest version`]);
    this.store.tx(() => (this.store.set(SKIPPED, version), this.store.event("news.skipped", "harness", { version, by })));
  }
}

/** What the page's own buttons do. An agent neither hides news nor turns it on or off. `look` reads the changelog and tells the open pages. */
export const newsTools = (news: News, look: () => void): Tools => ({
  new_versions: { about: "Switch on or off that the owner hears of new versions of Hamlet.", ownerOnly: true, args: { state: { type: "string", about: "on or off" } }, run: (a, by) => {
    if (a.state !== "on" && a.state !== "off") throw new Refused(["state is on or off"]);
    news.switch(a.state === "on", by);
    look();
  } },
  skip_version: { about: "Put the card about a new version away until there is a newer one.", ownerOnly: true, args: { version: { type: "string", about: "the version it shows" } }, run: (a, by) => news.skip(a.version, by) },
});
