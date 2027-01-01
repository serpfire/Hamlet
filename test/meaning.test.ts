// What a text means, as numbers: the cut into pieces, what is kept, and the model that is fetched once, checked and run in a thread of its own. The
// model itself is not fetched here. A small one that counts letters stands in for it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { close, closest, FILES, here, Meaning } from "../src/meaning.ts";
import { middle, pieces } from "../src/meaning-reader.ts";
import { Store } from "../src/store.ts";

const row = (...x: number[]): Float32Array<ArrayBuffer> => Float32Array.from(x);

test("a text is cut into the longest pieces the word list has, without big letters and accents, and each sign by itself", () => {
  const words = new Map(["un", "##like", "##ly", "cafe", "oven", ".", "(", ")", "30", "##0", "¥"].map((w, i) => [w, 1000 + i]));
  assert.deepEqual(pieces("Unlikely  CAFÉ", words), [101, 1000, 1001, 1002, 1003, 102]);
  assert.deepEqual(pieces("(oven.300)\tovens", words), [101, 1006, 1004, 1005, 1008, 1009, 1007, 100, 102], "a word that does not come out whole is one it does not know");
  assert.deepEqual(pieces("x".repeat(101), new Map([["x", 7], ["##x", 8]])), [101, 100, 102]);
  assert.deepEqual(pieces("", words), [101, 102]);
  const long = pieces("oven ".repeat(400), words);
  assert.deepEqual([long.length, long[0], long.at(-1)], [256, 101, 102], "the end stands there also when the text is longer than the model reads");
});

test("the middle of the pieces has the length 1, and what points the same way is close", () => {
  const m = middle(row(3, 0, 3, 8), 2);
  assert.deepEqual([...m].map((x) => +x.toFixed(2)), [0.6, 0.8]);
  assert.deepEqual([close(m, m).toFixed(2), close(row(1, 0), row(0, 1)), close(row(1, 0), row(-1, 0))], ["1.00", 0, 0]);
  assert.deepEqual([...middle(row(0, 0), 2)], [0, 0]);
});

test("many held beside each other are as near as each two of them are by themselves, and one that is not known is near to none", () => {
  const some = [row(1, 2, 3, 4, 5, 6), row(-1, 2, 0, 1, 5, 2), null, row(5, 4, 3, 2, 1, 0), row(0, 0, 0, 0, 0, 1)].map((n) => n && n.map((x) => x / Math.hypot(...n))), { two, beside } = closest(some);
  for (const [a, x] of some.entries()) for (const [b, y] of some.entries()) if (x && y) assert.ok(Math.abs(two(a, b)! - close(x, y)) < 1e-6 && Math.abs(close(x, y) - Math.max(0, x.reduce((s, n, i) => s + n * y[i], 0))) < 1e-6, `${a} ${b}`);
  assert.deepEqual([two(0, 2), beside(2, 0.01), beside(0, 0.01).map(([o]) => o), beside(0, 0.7).map(([o]) => o), beside(4, 0.01, 2).map(([o]) => o), closest([null, null]).beside(0, 0)], [null, [], [1, 3, 4], [1], [0, 1], []]);
  assert.deepEqual(beside(some[0]!, 0.01).map(([o, near]) => [o, near.toFixed(4)]), [[0, "1.0000"], ...beside(0, 0.01).map(([o, near]) => [o, near.toFixed(4)])], "one that is no longer there");
});

test("each text is read once, also after a restart, and one that waits goes in between many", async () => {
  const store = new Store(":memory:", () => 1), calls: string[][] = [], read = async (texts: readonly string[]) => (calls.push([...texts]), texts.map((t) => row(t.length, 1)));
  const m = new Meaning(store, read), many = m.of(Array.from({ length: 40 }, (_, i) => `text ${i}`)), one = m.of(["one that waits"]);
  assert.deepEqual([...(await one)[0]], [14, 1]);
  assert.deepEqual([(await many).length, calls.map((c) => c.length)], [40, [16, 1, 16, 8]]);
  assert.deepEqual((await m.of(["text 3", "text 39", "text 3"])).map((n) => n[0]), [6, 7, 6]);
  assert.deepEqual([...(await new Meaning(store, async () => { throw new Error("read again"); }).of(["text 39"]))[0]], [7, 1]);
  assert.equal(calls.length, 4);
});

test("two who ask for the same text at once have it read once", async () => {
  let n = 0;
  const m = new Meaning(new Store(":memory:", () => 1), async (texts) => (n++, texts.map(() => row(1))));
  await Promise.all([m.of(["a"]), m.of(["a"])]);
  assert.equal(n, 1);
});

test("when it cannot read it says why, and it is left alone for ten minutes", async () => {
  const at = { now: 1000 };
  let n = 0, fails = true;
  const m = new Meaning(new Store(":memory:", () => at.now), async (texts) => { n++; if (fails) throw new Error("no way out"); return texts.map(() => row(1)); });
  await assert.rejects(m.of(["a"]), /no way out/);
  await assert.rejects(m.of(["b"]), /no way out/);
  assert.deepEqual([n, m.trouble], [1, "no way out"]);
  (fails = false), (at.now += 600_000);
  await m.of(["b"]);
  assert.deepEqual([n, m.trouble], [2, null]);
});

/** A model that gives, for each piece, its number and 1, in place of the real one. */
const RUNTIME = `export const env = { wasm: {} };
export class Tensor { constructor(type, data, dims) { this.data = data; this.dims = dims; } }
export const InferenceSession = { create: async (bytes) => ({ run: async ({ input_ids: ids }) => {
  if (ids.data.includes(3n)) throw new Error("this text broke the model");
  if (ids.data.includes(4n)) process.exit(7);
  return { last_hidden_state: { data: Float32Array.from([...ids.data].flatMap((id) => [Number(id === 5n) * bytes.length, 1])), dims: [1, ids.data.length, 2] } };
} }) };`;
async function served(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "meaning-")), bodies: Record<string, string> = { "runtime.mjs": RUNTIME, "runtime.wasm": "wasm", "model.onnx": "12345", "vocab.txt": "a\nb\nc\nbreaks\nends\ncake\n" }, asked: string[] = [];
  const server = createServer((q, a) => { asked.push(q.url!.slice(1)); const body = bodies[q.url!.slice(1)]; a.writeHead(body === undefined ? 404 : 200).end(body); });
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  t.after(() => (server.close(), server.closeAllConnections(), rmSync(dir, { recursive: true, force: true })));
  const files = Object.entries(bodies).map(([name, body]) => ({ name, from: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`, sha256: createHash("sha256").update(body).digest("hex") }));
  return { dir, bodies, asked, files };
}

test("the model is fetched once, reads in a thread of its own, and goes on after a text that breaks it or ends it", async (t) => {
  const h = await served(t), read = here(h.dir, h.files);
  const [cake, none] = await read(["cake", "c"]);
  assert.ok(cake[0] > 0.8 && none[0] === 0, "the numbers are those of the model");
  await assert.rejects(read(["breaks"]), /this text broke the model/);
  await assert.rejects(read(["ends"]), /the thread that reads ended with 7/);
  assert.deepEqual([...(await read(["cake"]))[0]], [...cake]);
  assert.deepEqual([h.asked.length, readdirSync(h.dir).toSorted()], [4, ["model.onnx", "runtime.mjs", "runtime.wasm", "vocab.txt"]]);
});

test("a file that is not the one it should be is never run, and one that was changed is fetched again", async (t) => {
  const h = await served(t), real = h.bodies["runtime.mjs"];
  h.bodies["runtime.mjs"] = "export const bad = 1;";
  await assert.rejects(here(h.dir, h.files)(["cake"]), /runtime\.mjs from 127\.0\.0\.1:\d+ is not the file it should be, so it was thrown away/);
  assert.ok(!readdirSync(h.dir).some((f) => f.startsWith("runtime.mjs")));
  delete h.bodies["runtime.mjs"];
  await assert.rejects(here(h.dir, h.files)(["cake"]), /answered 404 for runtime\.mjs/);
  h.bodies["runtime.mjs"] = real;
  await here(h.dir, h.files)(["cake"]);
  writeFileSync(join(h.dir, "runtime.mjs"), "export const bad = 1;");
  assert.equal((await here(h.dir, h.files)(["cake"]))[0].length, 2);
});

test("what is fetched is named to the version, by an address that does not change", () => {
  for (const f of FILES) assert.match(f.from, /^https:\/\/(cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\d+\.\d+\.\d+\/|huggingface\.co\/Xenova\/all-MiniLM-L6-v2\/resolve\/[0-9a-f]{40}\/)/), assert.match(f.sha256, /^[0-9a-f]{64}$/);
});
