import assert from "node:assert/strict";
import { test } from "node:test";
import { spread } from "../ui/spread.js";

const LINES = 17 * 1.45;
/** A box with a name and a time, and words that take more lines the narrower it is. */
const given = (times: number[], words: number[] = [], width = 1304, room = 530) => ({ times, need: times.map(() => 174), width, room, tall: (i: number, w: number) => 74 + Math.ceil(((words[i] ?? 0) * 8.5) / (w - 32)) * LINES });
const FORM = [121, 2698, 1802, 21, 27, 47, 855, 15, 965, 1010, 398, 104, 769], FORM_WORDS = [0, 0, 0, 72, 0, 0, 0, 0, 0, 36];
const TOPIC = [7, 47, 4, 5, 7, 3, 16, 4, 3, 4, 1, 11, 43, 3, 0].map((m) => m * 60), TOPIC_WORDS = [28, 72, 170, 0, 0, 0, 34, 0, 0, 0, 0, 0, 54];

/** No two boxes touch, no line down runs through a box that is not its own, each line meets its box, and a group reads down in time. */
function clear(got: NonNullable<ReturnType<typeof spread>>, { tall, width }: ReturnType<typeof given>): void {
  const boxes = got.boxes.map((b: any, i: number) => ({ ...b, bottom: b.y + tall(i, b.w), right: b.left + b.w }));
  for (const [i, a] of boxes.entries()) {
    assert.ok(a.left >= 0 && a.right <= width + 0.01 && a.x + 7 >= a.left && a.x + 9 <= a.right, `the line to ${i} misses its box`);
    if (i > 0 && !got.first.has(i)) assert.ok(a.y >= boxes[i - 1].bottom && a.right > boxes[i - 1].right, `box ${i} is not below and right of the one before`);
  }
  for (const [i, a] of boxes.entries()) for (const [j, b] of boxes.entries()) {
    if (i === j) continue;
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.y || b.bottom <= a.y, `boxes ${i} and ${j} overlap`);
    assert.ok(!(a.x + 9 > b.left && a.x + 7 < b.right && b.y < a.y), `the line to ${i} crosses box ${j}`);
  }
}

test("a run of 13 steps and one of 15 fit a computer's screen, with nothing on top of anything", () => {
  for (const g of [given(FORM, FORM_WORDS), given(TOPIC, TOPIC_WORDS)]) {
    const got = spread(g)!;
    assert.ok(got.fits, `it is ${got.deep} tall`);
    clear(got, g);
    assert.ok(Math.abs(got.boxes.reduce((n: number, b: any) => n + b.wide, 0) - 1304) < 1, "the bar fills the page");
    assert.ok(got.boxes.every((b: any) => b.w >= 174), "no box is narrower than its own words");
  }
});

test("a short run is one stair, from its oldest step at the top left to its newest at the bottom right", () => {
  const g = given([960, 60, 18, 3840], [22, 0, 200, 0], 1472, 590), got = spread(g)!;
  assert.deepEqual([...got.first], []);
  assert.ok(got.fits);
  clear(got, g);
});

test("the longest step has the widest section", () => {
  const wide = spread(given(FORM, FORM_WORDS))!.boxes.map((b: any) => b.wide);
  assert.equal(wide.indexOf(Math.max(...wide)), 1);
  assert.ok(wide[1] > wide[4] * 3, "45 minutes look far longer than half a minute");
});

test("one step, steps of no length and very many steps are placed or refused, never half placed", () => {
  for (const times of [[60], [0, 0, 0], Array.from({ length: 40 }, (_, i) => (i % 7) * 60)]) {
    const g = given(times), got = spread(g)!;
    assert.equal(got.boxes.length, times.length);
    clear(got, g);
  }
  assert.equal(spread(given([])), null);
  assert.equal(spread(given(Array(120).fill(60))), null);
});

test("a run that goes on keeps its groups while they are about as good", () => {
  let first = spread(given(FORM, FORM_WORDS))!.first;
  for (let more = 5; more <= 60; more += 5) {
    const next = spread(given([...FORM.slice(0, -1), 769 + more], FORM_WORDS), first)!;
    assert.deepEqual([...next.first].sort(), [...first].sort());
    first = next.first;
  }
});
