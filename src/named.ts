// Which pull requests the owner names in the message that is being answered, so the orchestrator can take one in on the owner's own word.
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";
import { ownersLine } from "./who.ts";

/** A number that stands alone, so that 26 is never read out of 260, 26.5 or 26-12. */
const NUMBER = "#?[1-9]\\d{0,8}(?![\\w%]|[.,:/-]\\d)";
const NAMED = new RegExp(`(?<![\\w/-])(?:pull requests?|pulls?|PRs?|take(?: in)?)(?:\\s+number)?[\\s:]*(${NUMBER}(?:(?:\\s*,\\s*and|\\s*[,&]|\\s+and)\\s*${NUMBER})*)|(?<![\\w/#&-])(#${NUMBER.slice(2)})`, "gi");
/** How the Work page's own line begins (Sources.ask). It is kept as the owner's, but holds the words of pull requests and tracker items. */
const PAGE = /^Build these as one swarm\. /;

/** The numbers these words of the owner's name as pull requests. An address counts only when it is one of `home`, this repo's own. */
export function pullsNamed(words: string, home: string): Set<number> {
  if (PAGE.test(words)) return new Set();
  // What the owner quotes was written by someone else.
  const own = words.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n"), address = /https?:\/\/\S+/g;
  const linked = (own.match(address) ?? []).flatMap((a) => (a.toLowerCase().startsWith(`${home}/pull/`.toLowerCase()) ? /^([1-9]\d{0,8})(?![\w-])/.exec(a.slice(home.length + 6))?.[1] ?? [] : []));
  const said = [...own.replace(address, " ; ").matchAll(NAMED)].flatMap((m) => (m[1] ?? m[2]).match(/\d+/g) ?? []);
  return new Set([...linked, ...said].map(Number));
}

/** The owner's words in the message that the orchestrator's turn answers, or null when that message is not the owner's. Read from the chat's own
    record and not from the turn's text, which also holds what files, the page and the harness put in. */
export function answering(store: Store): string | null {
  const turn = store.one("select data from effects where kind = 'chat' and state = 'started'"), { by, line } = JSON.parse(turn?.data ?? "{}");
  if (by !== "owner" || !Number.isInteger(line)) return null;
  return ownersLine(store, line);
}

/** Refuses a pull request that the owner does not name in the message being answered. Its number is checked before GitHub hears it. */
export async function needNamed(store: Store, number: string, get: (number: string) => Promise<Readonly<{ url: string | null }>>): Promise<void> {
  if (!/^[1-9]\d{0,8}$/.test(number)) throw new Refused([`${JSON.stringify(number.slice(0, 40))} is not the number of a pull request`]);
  const words = answering(store);
  if (words === null) throw new Refused(["you are not answering a message of the owner's, so you cannot take a pull request in now. The owner can, on the Work page"]);
  const home = String((await get(number)).url ?? "").replace(/\/pull\/\d+$/, "");
  if (!pullsNamed(words, home).has(Number(number))) throw new Refused([`The owner's message does not name pull request ${number}, so you cannot take it in. The owner can name it here, such as "take PR ${number}", or take it on the Work page`]);
}
