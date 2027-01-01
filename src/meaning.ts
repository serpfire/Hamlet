// What a text means, as numbers, so that two that say the same in other words come out near each other. The numbers come from
// all-MiniLM-L6-v2, a small fixed model that is fetched once and then runs on this machine: no text leaves it, the same text
// always gives the same numbers, and it writes nothing and decides nothing. It cannot tell the same work from other work on
// the same page, so what it finds near is only asked about (same.ts). Without it everything goes on by words.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Store } from "./store.ts";

export type Numbers = Float32Array<ArrayBuffer>;
/** Gives the numbers of each of these texts, in their order. */
export type Read = (texts: readonly string[]) => Promise<readonly Numbers[]>;
type File = Readonly<{ name: string; from: string; sha256: string }>;

const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist", MODEL = "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9";
/** What is fetched once, 38 MB in all: the model, its word list, and what runs it. Nothing else than exactly these bytes is ever run. */
export const FILES: readonly File[] = [
  { name: "runtime.mjs", from: `${RUNTIME}/ort.wasm.bundle.min.mjs`, sha256: "51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd" },
  { name: "runtime.wasm", from: `${RUNTIME}/ort-wasm-simd-threaded.wasm`, sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d" },
  { name: "model.onnx", from: `${MODEL}/onnx/model_quantized.onnx`, sha256: "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1" },
  { name: "vocab.txt", from: `${MODEL}/vocab.txt`, sha256: "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3" },
];
/** Texts read before they are kept, how long a fetch may take, how long it is left alone after it failed, and how long the model stays in memory once nothing asks for it. */
const AT_ONCE = 16, FETCH_MS = 300_000, REST_MS = 600_000, IDLE_MS = 60_000;

/** How near two are, from 0 to 1. */
export const close = (a: Numbers, b: Numbers): number => between(a, 0, b, 0, a.length);
/** The same for two rows of so many numbers, from where each begins. Four sums at once take a third of the time of one. */
function between(a: Numbers, p: number, b: Numbers, q: number, long: number): number {
  let w = 0, x = 0, y = 0, z = 0;
  const end = p + long - (long % 4);
  for (; p < end; p += 4, q += 4) (w += a[p] * b[q]), (x += a[p + 1] * b[q + 1]), (y += a[p + 2] * b[q + 2]), (z += a[p + 3] * b[q + 3]);
  for (let i = 0; i < long % 4; i++) w += a[p + i] * b[q + i];
  return Math.max(0, Math.min(1, w + x + y + z));
}
/** Holds many beside each other: how near two of them are, or null where one is not known, and which of the first so many are at least this near to one of them, or to something else. They stand in one
    piece of memory, since to go from one to the next takes longer than to compare them. */
export function closest(of: readonly (Numbers | null)[]): Readonly<{ two: (a: number, b: number) => number | null; beside: (one: number | Numbers, from: number, first?: number) => (readonly [other: number, close: number])[] }> {
  const long = of.find((n) => n !== null)?.length ?? 0, all = new Float32Array(of.length * long);
  of.forEach((n, at) => n && all.set(n, at * long));
  return {
    two: (a, b) => (of[a] && of[b] ? between(all, a * long, all, b * long, long) : null),
    beside: (one, from, first = of.length) => {
      const found: (readonly [number, number])[] = [], at = typeof one === "number" ? one : -1, [here, begins] = typeof one === "number" ? [all, one * long] as const : [one, 0] as const;
      if (at < 0 || of[at]) for (let o = 0; o < first; o++) { const near = o === at ? 0 : between(here, begins, all, o * long, long); if (near >= from && of[o]) found.push([o, near]); }
      return found;
    },
  };
}
const sha = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
/** What stands for a text, and for the model that reads it, since another one gives other numbers. */
const printOf = (text: string): string => sha(`${MODEL}\n${text}`);

export class Meaning {
  private readonly store: Store;
  private readonly read: Read;
  private readonly held = new Map<string, Numbers>();
  private last: Promise<unknown> = Promise.resolve();
  private restsUntil = 0;
  /** Why no text could be read when it was last tried, or null. */
  trouble: string | null = null;

  constructor(store: Store, read: Read) {
    this.store = store;
    this.read = read;
  }

  /** The numbers of each text, in their order. What was read once is kept, so only what is new takes time, about a tenth of a second each. It throws when it cannot. */
  async of(texts: readonly string[]): Promise<readonly Numbers[]> {
    const prints = texts.map(printOf), left = new Map<string, string>();
    prints.forEach((p, i) => this.kept(p) || left.set(p, texts[i]));
    // One after the other, so that no text is read twice. Somebody who waits for one text goes in between those who read many.
    for (const more = [...left]; more.length > 0;) {
      const mine = this.last.then(() => this.some(more.splice(0, AT_ONCE).filter(([p]) => !this.held.has(p))));
      await (this.last = mine.catch(() => {}), mine);
    }
    return prints.map((p) => this.held.get(p)!);
  }

  /** The numbers of a text that was read before, or null. */
  known(text: string): Numbers | null {
    const print = printOf(text);
    return this.kept(print) ? this.held.get(print)! : null;
  }

  private kept(print: string): boolean {
    if (this.held.has(print)) return true;
    const bytes: Uint8Array | undefined = this.store.one("select numbers from meanings where print = ?", print)?.numbers;
    if (bytes) this.held.set(print, new Float32Array(Uint8Array.from(bytes).buffer));
    return bytes !== undefined;
  }

  private async some(some: readonly (readonly [print: string, text: string])[]): Promise<void> {
    if (some.length === 0) return;
    if (this.store.now() < this.restsUntil) throw new Error(this.trouble ?? "it rests");
    try {
      const got = await this.read(some.map(([, text]) => text));
      this.trouble = null;
      this.store.tx(() => some.forEach(([print], i) => (this.held.set(print, got[i]), this.store.run("insert into meanings (print, numbers) values (?, ?) on conflict do nothing", print, new Uint8Array(got[i].slice().buffer)))));
    } catch (error) {
      const why = (error as Error).message;
      if (this.trouble !== why) console.error("what items mean could not be read, so they are compared by their words alone:", why);
      (this.trouble = why), (this.restsUntil = this.store.now() + REST_MS);
      throw error;
    }
  }
}

/** Sees to it that the files are in the folder and are the right ones, and fetches what is not. */
export async function fetched(folder: string, files: readonly File[] = FILES): Promise<void> {
  await mkdir(folder, { recursive: true });
  await Promise.all(files.map(async ({ name, from, sha256 }) => {
    const at = join(folder, name), part = `${at}.${randomUUID()}.part`, there = await readFile(at).catch(() => null);
    if (there && sha(there) === sha256) return;
    const answer = await fetch(from, { signal: AbortSignal.timeout(FETCH_MS) }).catch((error: Error) => { throw new Error(`${new URL(from).host} could not be reached: ${(error.cause as Error | undefined)?.message ?? error.message}`); });
    if (!answer.ok) throw new Error(`${new URL(from).host} answered ${answer.status} for ${name}`);
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (sha(bytes) !== sha256) throw new Error(`${name} from ${new URL(from).host} is not the file it should be, so it was thrown away`);
    // When one of them fails the others still run, and whoever asks again meanwhile writes to a file of its own.
    await writeFile(part, bytes).then(() => rename(part, at)).finally(() => rm(part, { force: true }));
  }));
}

/** Reads with the model in this folder, in a thread of its own (meaning-reader.ts), so that nothing else waits for it. */
export function here(folder: string, files: readonly File[] = FILES): Read {
  let reader: Promise<Worker> | null = null, idle: NodeJS.Timeout | undefined;
  const stop = (): void => { const was = reader; (reader = null), void was?.then((w) => w.terminate(), () => {}); };
  return async (texts) => {
    clearTimeout(idle);
    try {
      const worker = await (reader ??= fetched(folder, files).then(() => { const w = new Worker(new URL("./meaning-reader.ts", import.meta.url), { workerData: { folder } }); return w.unref(), w; }));
      return await new Promise<Numbers[]>((resolve, reject) => {
        const gone = (code: number): void => done(() => reject(new Error(`the thread that reads ended with ${code}`))), failed = (error: Error): void => done(() => reject(error));
        const said = (got: { numbers?: Numbers[]; error?: string }): void => done(() => (got.numbers ? resolve(got.numbers) : reject(new Error(got.error))));
        const done = (then: () => void): void => { worker.off("message", said).off("error", failed).off("exit", gone), then(); };
        worker.on("message", said).on("error", failed).on("exit", gone), worker.postMessage(texts);
      });
    } catch (error) {
      stop();
      throw error;
    } finally {
      idle = setTimeout(stop, IDLE_MS).unref();
    }
  };
}
