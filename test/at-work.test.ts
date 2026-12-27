import assert from "node:assert/strict";
import { test } from "node:test";
import { atWork, deed, plain, reason } from "../src/at-work.ts";
import type { Session } from "../src/processes.ts";
import { Store } from "../src/store.ts";
import type { Seat } from "../src/zone.ts";
// @ts-expect-error a page file, which has no types
import { grouped, headline, held, stands } from "../ui/hands.js";

const MIN = 60_000, now = 100 * 86_400_000;
type Given = { state: string; n?: number; effect?: [string, number, string?]; said?: [string, number]; used?: [string, number] };

function world() {
  const at = { now }, store = new Store(":memory:", () => at.now);
  store.run("insert into swarms (id, goal, state) values ('s', 'g', 'running')");
  const on = (ms: number, work: () => void): void => { at.now = ms; work(); at.now = now; };
  const add = (key: string, { state, n = 1, effect, said, used }: Given): string => {
    const id = `s/${key}`, attempt = `${id}#${n}`;
    store.run("insert into tasks (id, swarm, key, title, brief, files, checks, kind, state, attempt) values (?, 's', ?, ?, 'b', '[]', '[]', 'build', ?, ?)", id, key, key, state, n);
    if (effect) store.run("insert into effects (key, kind, ref, data, state, queued, began) values (?, ?, ?, '{}', ?, ?, ?)", `${attempt}:${effect[0]}`, effect[0], attempt, effect[2] ?? "started", now - effect[1], effect[2] ? null : now - effect[1]);
    if (said) on(now - said[1], () => store.event("worker.said", attempt, { text: said[0] }));
    if (used) on(now - used[1], () => store.event("worker.used", attempt, { text: used[0] }));
    return id;
  };
  return { store, on, add };
}
const seat = (who: string, ago: number, waiting = true): Seat => ({ what: "t", who, at: now - ago, waiting });
const session = (ref: string, more: Partial<Session> = {}): Session => ({ what: "Building: x", ref, pid: 1, since: now - 40 * MIN, heard: now, context: null, memory: 1e8, cpu: 0, ...more });

test("each change says what it is doing and since when, and one that waits for room is not called busy", () => {
  const { store, add, on } = world();
  add("builds", { state: "running", effect: ["turn", 5 * MIN], used: ["Bash git status", MIN] });
  add("builder-waits", { state: "running", effect: ["turn", 30 * MIN], used: ["mcp__harness__run_test ", 29 * MIN] });
  add("tests", { state: "checking", effect: ["check", 3 * MIN] });
  add("check-waits", { state: "checking", effect: ["check", 8 * MIN] });
  add("reviewed", { state: "checking", effect: ["review", 4 * MIN] });
  add("proofs-wait", { state: "checking", effect: ["review", 20 * MIN] });
  add("one-proof-waits", { state: "checking", effect: ["review", 20 * MIN] });
  add("next", { state: "running", effect: ["turn", 2 * MIN, "pending"] });
  add("looked-at", { state: "waiting" });
  add("asked", { state: "waiting" });
  add("asks-hamlet", { state: "waiting", said: ["Which name?", 7 * MIN] });
  add("done", { state: "done" });
  store.set("looking.s/looked-at#1", "1");
  store.run("insert into tours (task, about, items, at) values ('s/looked-at', 'a', '[]', ?)", now - 6 * MIN);
  store.run("insert into decisions (id, task, question, options, recommended, one_way, message, stage) values ('s/asked?1', 's/asked', 'q', '[]', 'x', 0, 1, 'owner')");
  on(now - 9 * MIN, () => store.event("decision.asked", "s/asked?1", {}));
  const sessions = [session("s/reviewed#1:ux"), session("s/reviewed#1:security"), session("s/proofs-wait#1:ux"), session("s/one-proof-waits#1:ux"), session("s/one-proof-waits#1:security")];
  const { hands, room } = atWork(store, sessions, [seat("s--builder-waits", 29 * MIN), seat("s--tests", 2 * MIN, false), seat("s--check-waits", 8 * MIN), seat("proof-try-s-proofs-wait-1-ux-0", 12 * MIN), seat("proof-try-s-one-proof-waits-1-ux-0", 12 * MIN), seat("batch-3", 15 * MIN)], ["ux", "security"]);
  assert.deepEqual(hands.map((h) => [h.task.slice(2), h.doing, h.since === null ? null : (now - h.since) / MIN, h.asks]), [
    ["builds", "build", 5, null], ["builder-waits", "room", 29, null], ["tests", "test", 3, null], ["check-waits", "room", 8, null], ["reviewed", "review", 4, null], ["proofs-wait", "room", 12, null],
    ["one-proof-waits", "review", 20, null], ["next", "next", 2, null], ["looked-at", "answer", 6, "screen"], ["asked", "answer", 9, "owner"], ["asks-hamlet", "answer", 7, "hamlet"],
  ]);
  assert.deepEqual([room.waiting, (now - room.longest!) / MIN, room.mine], [5, 29, 4], "a batch waits too, and is no change of its own");
  assert.deepEqual(hands[4].reviewers, ["ux", "security"]);
  assert.equal(hands[0].last!.text, "Reading code");
  assert.ok(hands.every((h) => h.odd.length === 0), "waiting for room is not the agent's fault");
});

test("a proof is shown under its own change, also when another change's name begins the same", () => {
  const { store, add } = world();
  add("copy", { state: "checking", effect: ["review", 20 * MIN] });
  add("copy-shapes", { state: "checking", effect: ["review", 20 * MIN] });
  const doing = (...who: string[]) => atWork(store, [], who.map((w) => seat(w, MIN)), ["ux", "loud-failures"]).hands.map((h) => h.doing);
  for (const own of ["bare.s--copy-shapes-1", "before-s-copy-shapes-1", "proof-new-s-copy-shapes-ux-0", "proof-new-s-copy-shapes-loud-failures-2", "proof-try-s-copy-shapes-1-ux-0", "proof-s-copy-shapes-1-ux-0", "proof-try-s-copy-shapes-1-judge-1790000000000-0-1"]) assert.deepEqual(doing(own), ["review", "room"], own);
  assert.deepEqual(doing("proof-new-s-copy-ux-0"), ["room", "review"]);
});

test("a proof run again after a fix, or for a second reader, is shown under the change its finding is about", () => {
  const { store, add } = world();
  add("a", { state: "checking", effect: ["review", 20 * MIN] });
  add("b", { state: "checking", effect: ["review", 20 * MIN] });
  store.run("insert into findings (id, task, sha, reviewer, shadow, severity, file, line, problem, harm, proof, state) values (7, 's/b', 'x', 'ux', 0, 'serious', 'f', 1, 'p', 'h', null, 'proven')");
  for (const who of ["proof-again-7", "proof-second-7"]) {
    const { hands, room } = atWork(store, [], [seat(who, MIN)], ["ux"]);
    assert.deepEqual([hands.map((h) => h.doing), room.mine], [["review", "room"], 1], who);
  }
  assert.deepEqual(atWork(store, [], [seat("proof-again-8", MIN)], ["ux"]).hands.map((h) => h.doing), ["review", "review"], "a finding that is not there is nobody's");
});

test("a review that keeps starting over is said, until its agent has worked on it again", () => {
  const { store, add } = world(), id = add("a", { state: "checking", effect: ["review", MIN] }), odd = () => atWork(store, [], [], []).hands[0].odd.map((o) => o.text);
  const ended = (reviewed: boolean, n: string): void => store.event("review.ended", `${id}#1:review:${n}`, reviewed ? { reviewed } : { reviewed, why: "it ran out of time" });
  ended(false, "1");
  assert.deepEqual(odd(), [], "once is not odd");
  ended(false, "1.1"), ended(false, "1.2"), ended(true, "1.3");
  store.event("review.ended", "s/ab#1:review:1", { reviewed: false, why: "x" });
  assert.deepEqual(odd(), ["Its review has started over 3 times, last because it ran out of time."]);
  store.event("turn.ended", `${id}#1:turn:2`, { outcome: "finished" });
  assert.deepEqual(odd(), []);
});

test("the tokens of a change grow with each new event, and none is counted twice", () => {
  const { store, add } = world(), id = add("a", { state: "running", effect: ["turn", MIN] }), tokens = () => atWork(store, [], [], []).hands[0].tokens;
  assert.equal(tokens(), 0);
  store.event("worker.turn", `${id}#1`, { tokens: 100 });
  assert.deepEqual([tokens(), tokens()], [100, 100]);
  store.event("worker.said", `${id}#1`, { text: "x" }), store.event("worker.review", `${id}#1:ux`, { tokens: 20 }), store.event("worker.turn", `${id}#2`, { tokens: 3 });
  assert.deepEqual([tokens(), tokens()], [123, 123]);
});

test("what is odd is said with its reason, and only against enough to compare with", () => {
  const { store, add, on } = world();
  const why = (type: string, ref: string, text: string): void => on(now - 60 * MIN, () => store.event(type, ref, { why: text }));
  const spend = (task: string, tokens: number): void => store.event("worker.turn", `${task}#1`, { tokens });
  add("again", { state: "running", n: 5, effect: ["turn", MIN] });
  why("attempt.failed", "s/again#4", "it ran out of time");
  add("back", { state: "running", effect: ["turn", MIN] });
  why("car.ejected", "s/back", "Its checks passed alone but fail on current main:\n$ npm test"), why("car.ejected", "s/back", "It no longer fits on main: these files conflict: a.js.");
  add("dear", { state: "running", effect: ["turn", MIN] });
  spend("s/dear", 900);
  add("quiet", { state: "running", effect: ["turn", 40 * MIN], used: ["Bash x", 20 * MIN] });
  add("busy", { state: "running", effect: ["turn", 40 * MIN], used: ["Bash x", 20 * MIN] });
  add("stopped", { state: "failed", n: 3 });
  why("attempt.failed", "s/stopped#3", "the agent says it cannot be done: The key is **missing**. More follows.");
  store.run("insert into wakes (at, why, task) values (?, 'w', 's/stopped')", now + 5 * MIN);
  const sessions = [session("s/quiet#1", { heard: now - 20 * MIN }), session("s/busy#1", { heard: now - 20 * MIN, cpu: 90 })];
  const odd = () => Object.fromEntries(atWork(store, sessions, [], []).hands.map((h) => [h.task.slice(2), h.odd.map((o) => o.text)]));
  assert.deepEqual(odd(), {
    again: ["This is try 5. The one before ended because it ran out of time."], back: ["It came back from the line twice, last because other work changed the same files first."], dear: [],
    quiet: ["Its agent has shown no sign of work for 20 minutes."], busy: [], stopped: ["It stopped: its agent cannot go on: The key is missing."],
  });
  assert.equal(atWork(store, [], [], []).hands.at(-1)!.looks, now + 5 * MIN);
  for (let i = 0; i < 20; i += 1) {
    const id = add(`live${i}`, { state: "done" });
    store.run("insert into cars (task, sha, state) values (?, 'x', 'landed')", id);
    spend(id, 100);
    store.run("insert into effects (key, kind, ref, data, state, queued, began, ended) values (?, 'turn', ?, '{}', 'done', ?, ?, ?)", `old${i}`, `${id}#1`, now - 90 * MIN, now - 90 * MIN, now - 88 * MIN);
  }
  assert.deepEqual(odd().dear, ["It has used about 9 times the tokens of a typical change."]);
  assert.deepEqual(odd().busy, ["This step takes much longer than usual."]);
});

test("reasons and deeds are told in plain words, cut at a word", () => {
  assert.equal(plain("**Done.** It `works`. More."), "Done.");
  assert.equal(plain("one two three four", 9), "one two…");
  assert.equal(reason("these are the words"), "these are the words");
  assert.equal(reason("7 findings are still open after the fix:\n- a/b.vue:84 copy() takes"), "7 of the reviewers' findings are still open after the fix");
  assert.equal(reason(""), "");
  assert.deepEqual(["mcp__harness__run_test ", "Bash npm test -- a", "Bash sed -i '' a", "Edit a.js", "mcp__harness__look ", "Grep x", "mcp__harness__ask_lead ", "Skill x"].map(deed), ["Running a test", "Running a test", "Changing code", "Changing code", "Looking at its screen", "Reading code", "Asking Hamlet something", "Working"]);
});

test("the page puts the owner's first, then what is odd, and each change in one place only", () => {
  const h = (task: string, doing: string, more: object = {}) => ({ task, doing, since: 5, asks: null, odd: [], reviewers: [], ...more }), odd = (kind: string) => [{ kind, text: "x" }];
  const hands = [h("a", "build"), h("b", "answer", { asks: "screen", odd: odd("tries") }), h("c", "stopped", { odd: odd("stopped") }), h("d", "build", { odd: odd("tokens") }), h("e", "room", { odd: [...odd("tries"), ...odd("back")] }), h("f", "build", { since: 2 }), h("g", "answer", { asks: "hamlet" }), h("i", "next", { since: null })];
  const { yours, odd: look, rest } = grouped(hands);
  assert.deepEqual([yours, look, ...rest.map((g: any) => g.hands)].map((l: any) => l.map((x: any) => x.task).join("")), ["b", "ce", "g", "fad", "i"]);
  assert.equal(headline(hands), "2 waiting for an answer, 1 waiting for room to test, 3 being built, 1 between two steps and 1 stopped.");
  assert.equal(headline([]), "Nothing is being worked on.");
  assert.equal(stands(h("r", "review", { reviewers: ["ux", "new-one"] })), "Being reviewed for how it looks and works and new-one");
  assert.deepEqual([held({ crowded: "x", resting: {} }), held({ crowded: null, resting: { claude: "y" } }), held({ crowded: null, resting: {} })], ["No new work starts until this computer is less busy.", "No new work starts until Claude has a plan with room.", null]);
});
