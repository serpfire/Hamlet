// A reviewer's proof that fails on a change is run on the code from before it too. When it passes there, the change makes the
// difference, and whoever reads the finding is told. When it fails there as well nothing follows, since so does a proof of
// anything new or left out, of an older fault, and one that is wrong. So that is told to the reviewer who tries the proof and
// to nobody else. None of this drops a finding, lowers it or settles it.
import { createHash } from "node:crypto";
import { LATE } from "./bites.ts";
import { failurePart, namedFailed, starved } from "./flaky.ts";
import { ruleOn } from "./planning.ts";
import type { Repo } from "./repo.ts";
import type { Proof, Shown } from "./review.ts";
import type { Store } from "./store.ts";

/** `passes`: it passes there, and fails on the change each time. `fails`: it fails there too. `unclear`: all else. */
export type Before = Readonly<{ found: "passes" | "fails" | "unclear"; /** What it says there when it fails, or what makes it unclear. */ why: string }>;
/** A command of a proof that failed, what it said, and the machine it ran on. */
export type Failed = Readonly<{ command: string; out: string; on?: string }>;
/** A proof that failed on a change. `ref` is the work it is about, such as s/a#1:security. With `anew` its reviewer tries it, and no run from before answers for it. */
type Tried = Readonly<{ ref: string; sha: string; proof: Proof; shown: Shown; anew: boolean }>;

/** The longest that it may take in all, waiting for room included. */
const MOST_MS = 5 * 60_000;
const DAY = 86_400_000;

const unclear = (why: string): Before => ({ found: "unclear", why });
/** What one run of a proof comes to. `where` is the code it ran on. */
const read = ({ state, why, out, failed = [{ command: "", out }] }: Shown, where: string): Before => (state === "refuted" ? { found: "passes", why: "" } : state === "none" ? unclear(`${where}, ${why}`)
  : failed.some((f) => starved(f.out) || f.out.search(LATE) >= 0) ? unclear(`${where}, it only ran out of time, as it may on a busy machine`)
  // Its first error, with the next line where it ends in a colon.
  : { found: "fails", why: /^\s*(\w*Error\b(?:.*:\s*\S.*|.*))/m.exec(failurePart(failed[0].out))?.[1].replace(/\s+/g, " ").slice(0, 200) ?? "" });
const HERE = "on this change", THERE = "on the code from before";

/** What everybody who reads the finding is told when it passes there. */
export const PASSED = "On the code from before this change the proof passed, in one run, and on the change it failed in two. Unless that was chance, the change made the difference, by a fault or because it was meant to.";
/** What the reviewer who tries a proof is told. */
export const toldBefore = ({ found, why }: Before): string => (found === "passes" ? PASSED : `Whether this change makes the difference cannot be told: ${found === "unclear" ? `${why}.`
  : `${THERE} it fails too${why === "" ? "" : ` (${why})`}. So does a proof of anything new or left out, one of an older fault, and one that is wrong. Look which it is, and file a real finding all the same.`}`);

/** Looks at it once it has failed on the change. `prove` runs the same commands on another commit, each on the machine it failed on. Null with the rule off. No run that goes wrong stops a review. */
export async function beforeChange(store: Store, repo: Repo, { ref, sha, proof, shown, anew }: Tried, prove: (sha: string, signal: AbortSignal) => Promise<Shown>, signal: AbortSignal): Promise<Before | null> {
  const task = ref.split(/[#:]/)[0], began = store.now(), key = createHash("sha1").update(JSON.stringify([sha, proof.command, proof.files])).digest("hex").slice(0, 16);
  if (!ruleOn(repo.project, store, "before", task)) return null;
  // One that was tried and is then filed has its answer, unless it did not pass there each time.
  const had = anew ? [] : store.all("select data from events where ref = ? and type = 'proof.before'", task).map((e) => JSON.parse(e.data)).filter((d) => d.key === key).map(({ found, why }): Before => ({ found, why }));
  if (had.length > 0) return had.find((b) => b.found !== "passes") ?? had[0];
  let said: Before, error: string | undefined;
  try {
    said = await look(repo, { sha, proof, shown }, prove, AbortSignal.any([signal, AbortSignal.timeout(MOST_MS)]));
  } catch (e) {
    said = unclear("it could not be run again"), error = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
  }
  if (!signal.aborted) store.event("proof.before", task, { key, ...said, error, ms: store.now() - began });
  return said;
}

async function look(repo: Repo, { sha, proof, shown }: Pick<Tried, "sha" | "proof" | "shown">, prove: (sha: string, signal: AbortSignal) => Promise<Shown>, limit: AbortSignal): Promise<Before> {
  const own = proof.files.map((f) => f.path), now = read(shown, HERE);
  if (now.found === "unclear") return now;
  // A test that the change put into a file of the repo is not in the code from before, and that run passes without it.
  if (own.length === 0 || shown.failed!.some((f) => namedFailed(f.out).some((t) => !own.some((o) => o === t || o.endsWith(`/${t}`))))) return unclear("what failed is not a test that the proof brings");
  const ran = await prove(await repo.git(repo.project.repo, "rev-parse", `${sha}^`), limit);
  // A file that cannot load there, since what it asks for is new, fails as well, though Vitest then says that it ran no test.
  const there = read(ran.state === "none" && namedFailed(ran.out).length > 0 ? { ...ran, state: "shown" } : ran, THERE);
  if (there.found !== "passes") return there;
  // The first run may have failed by chance, or for a machine that was busy just then.
  const again = read(await prove(sha, limit), HERE);
  return again.found === "fails" ? there : again.found === "passes" ? unclear("it failed on this change once and then passed, so it may fail by chance") : again;
}

/** How often each came out over some days, for whoever decides whether it stays on. */
export function proofsBefore(store: Store, days: number): object {
  const all = store.all("select data from events where type = 'proof.before' and at >= ?", store.now() - days * DAY).map((e) => JSON.parse(e.data)), of = (found: Before["found"]): number => all.filter((e) => e.found === found).length;
  return { passes_there: of("passes"), fails_there_too: of("fails"), cannot_be_told: of("unclear"), minutes_added: Math.round(all.reduce((n, e) => n + e.ms, 0) / 6000) / 10 };
}
