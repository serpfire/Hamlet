// The improvement loop inside the service: what its parts are given, and where they are heard. Each part is a file of its own, so that
// service.ts and the Progress page do not change when one of them does. The long runs are commands beside the service, which restarts often.
import type { Audits } from "./audit/run.ts";
import type { Tools } from "./control.ts";
import type { Engine } from "./engine.ts";
import type { Learning } from "./learn.ts";
import { modelDayPart } from "./model-day-part.ts";
import { modelRunsPart, type Beside } from "./model-runs.ts";
import { metered, ModelUses, useFile, type Meter } from "./model-use.ts";
import type { Planning } from "./planning.ts";
import type { Worker } from "./ports.ts";
import type { Progress } from "./progress.ts";
import type { Project } from "./project.ts";
import { registerPart } from "./register-part.ts";
import type { Repo } from "./repo.ts";
import { selfBuildPart } from "./self-build-part.ts";
import type { Reader } from "./store.ts";

/** What a part may use. A model only through a meter, which needs the owner's yes (model-use.ts). */
export type Loop = Readonly<{ engine: Engine; project: Project; repo: Repo; learning: Learning; progress: Progress; audits: Audits; planning?: Planning; uses: ModelUses; workers: (meter: Meter) => Record<string, Worker> }>;
export type Part = Readonly<{ tools?: Tools;
  /** What the page reads at /api/loop/<the part's name>. */
  page?: (asked: URLSearchParams) => unknown;
  /** After each regular look back, which comes every 20 finished tasks (learn.ts). */
  looked?: () => void;
  minute?: () => void | Promise<void>;
  stop?: () => Promise<void> }>;

/** What an improvement is meant to do, written down before it is built, in the event `idea.written` with the improvement's number as its ref.
    `measure` is one that progress.ts knows, `percent` how much it should fall, `worse` what it could harm, `seqs` the log entries that show the problem. */
export type Idea = Readonly<{ measure: string; percent: number; worse: string; part: string | null; seqs: readonly number[] }>;
export function ideaOf(store: Reader, improvement: number): Idea | null {
  const row = store.one("select data from events where type = 'idea.written' and ref = ? order by seq desc limit 1", String(improvement));
  return row ? JSON.parse(row.data) : null;
}

/** `beside` starts a command of the loop beside the service, or is null where none may be started. */
export function makeLoop({ workers, beside, ...given }: Omit<Loop, "uses" | "workers"> & Readonly<{ workers: Readonly<Record<string, Worker>>; beside: Beside | null }>): Readonly<{ tools: Tools; page: (name: string, asked: URLSearchParams) => unknown; looked: () => void; minute: () => void; stop: () => Promise<void> }> {
  const uses = new ModelUses(useFile(given.project.name), given.engine.store.now), loop: Loop = { ...given, uses, workers: (meter) => metered(workers, meter) };
  const parts: Readonly<Record<string, Part>> = { "model-use": modelRunsPart(loop, beside), register: registerPart(loop), "model-day": modelDayPart(loop), "self-build": selfBuildPart(loop) }, all = Object.values(parts);
  const told = (error: unknown): void => console.error("the improvement loop:", error);
  return {
    tools: Object.assign({}, ...all.map((p) => p.tools ?? {})),
    page: (name, asked) => (Object.hasOwn(parts, name) ? parts[name].page?.(asked) : undefined),
    // A fault in one part stops neither the others nor the service.
    looked: () => all.forEach((p) => { try { p.looked?.(); } catch (error) { told(error); } }),
    minute: () => all.forEach((p) => void (async () => p.minute?.())().catch(told)),
    stop: async () => void (await Promise.all(all.map((p) => p.stop?.()))),
  };
}
