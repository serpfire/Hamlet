// The thread that turns texts into what they mean (meaning.ts). It cuts a text into the pieces the model knows, has the model read them, and gives the
// middle of what the model makes of each piece, brought to one length, as the model's makers say it is to be used.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

/** What the model reads of a text, in pieces. The rest is left out, so what an item is about has to stand at its start, as it does. */
const MOST = 256, LETTERS = MOST * 6;
/** Its own signs: the start of a text, its end, and a word it does not know. A longer word than LONG it does not know either. */
const START = 101, END = 102, UNKNOWN = 100, LONG = 100;

/** A text in the pieces of the word list, by the longest that fits, as BERT cuts it: small letters, no accents, and each sign by itself. */
export function pieces(text: string, words: ReadonlyMap<string, number>): number[] {
  const out = [START], clean = text.slice(0, LETTERS).normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().replace(/[\0\ufffd]|(?![\t\n\r])\p{C}/gu, "");
  for (const [word] of clean.matchAll(/[\p{P}$+<=>^`|~]|[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]|[^\s\p{P}$+<=>^`|~\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+/gu)) {
    const letters = [...word], got: number[] = [];
    for (let at = 0; at < letters.length;) {
      let end = letters.length > LONG ? at : letters.length, id: number | undefined;
      while (end > at && (id = words.get((at > 0 ? "##" : "") + letters.slice(at, end).join(""))) === undefined) end--;
      if (id === undefined) { got.splice(0, got.length, UNKNOWN); break; }
      got.push(id), (at = end);
    }
    out.push(...got);
    if (out.length >= MOST) break;
  }
  return [...out.slice(0, MOST - 1), END];
}

/** The middle of the rows, one for each piece, as one row of length 1. */
export function middle(rows: Float32Array, wide: number): Float32Array<ArrayBuffer> {
  const sum = new Float64Array(wide);
  rows.forEach((x, i) => (sum[i % wide] += x));
  const long = Math.hypot(...sum) || 1;
  return Float32Array.from(sum, (x) => x / long);
}

if (workerData?.folder && parentPort) {
  const file = (name: string): string => join(workerData.folder, name), port = parentPort;
  const ready = (async () => {
    const run = await import(pathToFileURL(file("runtime.mjs")).href);
    // One thread is enough, and more would start workers of their own.
    (run.env.wasm.numThreads = 1), (run.env.wasm.wasmBinary = readFileSync(file("runtime.wasm")));
    return { run, model: await run.InferenceSession.create(new Uint8Array(readFileSync(file("model.onnx")))), words: new Map(readFileSync(file("vocab.txt"), "utf8").split("\n").map((w, i) => [w.trimEnd(), i] as const)) };
  })();
  port.on("message", async (texts: string[]) => {
    try {
      const { run, model, words } = await ready, numbers: Float32Array[] = [];
      for (const text of texts) {
        const ids = pieces(text, words), row = (of: (id: number) => number): unknown => new run.Tensor("int64", BigInt64Array.from(ids, (id) => BigInt(of(id))), [1, ids.length]);
        const { last_hidden_state: got } = await model.run({ input_ids: row((id) => id), attention_mask: row(() => 1), token_type_ids: row(() => 0) });
        numbers.push(middle(got.data, got.dims[2]));
      }
      port.postMessage({ numbers });
    } catch (error) {
      port.postMessage({ error: (error as Error).message });
    }
  });
}
