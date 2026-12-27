import assert from "node:assert/strict";
import { test } from "node:test";
import { Last } from "../src/last.ts";

test("the last answer stands until a newer read ends, an older one never replaces it, and a failed read leaves it", async () => {
  const ends: { yes: (v: string) => void; no: (e: Error) => void }[] = [];
  const list = new Last(() => new Promise<string>((yes, no) => ends.push({ yes, no })));
  assert.equal(list.last, null);
  const first = list.fresh(), second = list.fresh();
  ends[1].yes("new");
  assert.equal(await second, "new");
  ends[0].yes("old");
  assert.equal(await first, "old", "who asked still gets the answer to its own read");
  assert.equal(list.last, "new");
  const third = list.fresh();
  assert.equal(list.last, "new", "it is there while it is read again");
  ends[2].no(new Error("the tracker is down"));
  await assert.rejects(third, /tracker is down/);
  assert.equal(list.last, "new");
});
