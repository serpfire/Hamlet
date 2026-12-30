import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentTools } from "../src/agent-tools.ts";
import { apartFigures } from "../src/apart.ts";
import { callTool, makeTools } from "../src/control.ts";
import { Engine, RULES } from "../src/engine.ts";
import type { Learning } from "../src/learn.ts";
import { type Apart, apartProblems, planProblems, type TaskPlan } from "../src/plan.ts";
import type { Plans } from "../src/plans.ts";
import type { Project } from "../src/project.ts";
import type { Queue } from "../src/queue.ts";
import { Store } from "../src/store.ts";

const project = { allowChecks: ["true"], quickChecks: ["true"], track: null } as unknown as Project;
const PARTS = "a changes only saveCard, b only the refund route", said = (other: string, file = "x.js"): Apart[] => [{ with: other, file, parts: PARTS }];
const task = (key: string, files: string[] = [`${key}.js`], more: Partial<TaskPlan> = {}): TaskPlan => ({ key, title: key, brief: `do ${key}`, deps: [], files, checks: ["true"], ...more });
/** `n` tasks, each waiting for the one before: t1 to tn. */
const row = (n: number, more: Partial<TaskPlan> = {}): TaskPlan[] => Array.from({ length: n }, (_, i) => task(`t${i + 1}`, undefined, { ...(i > 0 ? { deps: [`t${i}`] } : {}), ...(i === n - 1 ? more : {}) }));
function hamlet(slots = 4) {
  const store = new Store(":memory:", () => 1000), engine = new Engine(store, { ...RULES, slots }), tools = makeTools(engine, {} as Queue, project, {} as Plans, {} as Learning);
  const call = async (name: string, args: object): Promise<unknown> => callTool(tools, name, args, "orchestrator");
  const brief = (key: string): string => engine.turnInput(store.one("select * from effects where ref = ? and kind = 'turn'", `s/${key}#1`)!).brief;
  return { store, engine, call, brief };
}

test("two tasks may share a file side by side only when the plan says of that very file which part each changes", () => {
  const files = ["x.js", "y.js"], refused = (a: Partial<TaskPlan>, b: Partial<TaskPlan> = {}, own = files, other = files): string => planProblems([task("a", own, a), task("b", other, b)]).join("\n");
  assert.match(refused({}), /^a and b could run together but both may change x\.js: add a dependency or split the file/, "nothing said, nothing changed");
  assert.equal(refused({ apart: said("b") }, {}, ["x.js"], ["x.js"]), "");
  assert.equal(refused({}, { apart: said("a") }, ["x.js"], ["x.js"]), "", "either of the two may say it");
  assert.match(refused({ apart: said("b") }), /both may change y\.js/, "the other file is still shared");
  assert.match(refused({ apart: said("c") }), /both may change x\.js/, "it is said of another task");
  assert.match(refused({ apart: said("b", "src/x.js") }, {}, ["src/**"], ["src/x.js"]), /both may change src\/\*\*/, "a folder is no part of a file");
  for (const apart of [[{ with: "b", file: "x.js", parts: "different parts" }], [{ with: "b" }], "b", [null]]) assert.match(refused({ apart } as any, {}, ["x.js"], ["x.js"]), /^a: apart is only when/m);
});

test("both run at once and both are told, one that is at work by a message", async () => {
  const h = hamlet();
  await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x.js"], { apart: said("b") }), task("b", ["x.js"]), task("c")] });
  assert.equal(h.store.one("select count(*) n from tasks where state = 'running'")!.n, 3);
  for (const [key, other] of [["a", "b"], ["b", "a"]]) assert.match(h.brief(key), new RegExp(`^do ${key}\n\nAnother task changes its own part[^]*- x\\.js, with s/${other}: ${PARTS}\nKeep to your part`));
  assert.equal(h.brief("c"), "do c");
  await h.call("add_tasks", { swarm: "s", tasks: [task("d", ["c.js"], { apart: said("c", "c.js") })] });
  assert.match(h.store.one("select body from messages where recipient = 's/c'")?.body ?? "", /- c\.js, with s\/d: /);
  await assert.rejects(h.call("add_tasks", { swarm: "s", tasks: [task("e", ["c.js"], { apart: said("c", "c.js") })] }), /d and e could run together|e and d could run together/, "what one says does not hold for a third");
  await assert.rejects(h.call("add_tasks", { swarm: "s", tasks: [task("f", ["f.js"], { apart: said("nobody") })] }), /f: apart names nobody, which is no other task/);
  assert.throws(() => h.engine.takeFiles("s/a", ["y.js", "c.js"], "w"), /both may change c\.js/, "nor for a file that is claimed later");
});

test("what a new task says has to be about another task and a file that both list, and a form that is wrong is refused, not a crash", async () => {
  const h = hamlet(), wrong = (apart: Apart[]): string => apartProblems([task("old", ["x.js"])], [task("a", ["x.js", "z.js"], { apart }), task("b", ["x.js"])]).join("\n");
  assert.deepEqual([wrong(said("b")), wrong(said("old"))], ["", ""]);
  assert.match(wrong(said("later")), /apart names later, which is no other task/), assert.match(wrong(said("a")), /apart names a, which is no other task/);
  assert.match(wrong(said("b", "z.js")), /z\.js, which b does not list/), assert.match(wrong(said("b", "q.js")), /which a does not list[^]*which b does not list/);
  for (const long_chain of [true, 5, ["x"], {}]) await assert.rejects(h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", undefined, { long_chain } as any)] }), /a: long_chain is only for/);
  await assert.rejects(h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x.js"]), task("b", ["x.js"])] }), /split the file\. When both list that one file[^]*in apart instead/);
});

test("one that is being checked reads it if it has to go on, and nobody hears of a task that left the file", async () => {
  const h = hamlet();
  await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x.js"])] });
  h.store.run("update tasks set state = 'checking' where id = 's/a'");
  await h.call("add_tasks", { swarm: "s", tasks: [task("b", ["x.js"], { apart: said("a") })] });
  assert.deepEqual([h.store.one("select sender, turn from messages where recipient = 's/a'"), h.store.one("select state from tasks where id = 's/a'")!.state].map((x) => JSON.stringify(x)), ['{"sender":"harness","turn":null}', '"checking"']);
  assert.match(h.brief("b"), /with s\/a/);
  h.store.run("update tasks set files = '[\"y.js\"]' where id = 's/a'"), assert.equal(h.brief("b"), "do b");
  h.store.run("update tasks set files = '[\"x.js\"]', state = 'dropped' where id = 's/a'"), assert.equal(h.brief("b"), "do b");
});

test("a builder that proposes work cannot say this of it", async () => {
  const h = hamlet(), agents = new AgentTools(h.engine, Buffer.from("k"), () => []);
  await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x.js"])] });
  const propose = (tasks: object[]) => agents.handle("s/a#1", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_tasks", arguments: { tasks } } });
  assert.match(JSON.stringify(await propose([task("b", ["x.js"], { apart: said("a") })])), /could run together(?![^]*apart)/);
  assert.match(JSON.stringify(await propose(row(7))), /Added t1/, "nor is it asked why its own tasks wait on each other");
});

test("a chain of over five tasks says why, once, and finished work does not count", async () => {
  const h = hamlet(1), make = (id: string, tasks: TaskPlan[]) => h.call("create_swarm", { id, goal: "g", tasks }), why = "each step reads the table that the last one fills";
  await make("five", row(5));
  await assert.rejects(make("s", row(8)), (e: Error) => /t6 is number 6 in a row[^]*t1, t2, t3, t4, t5, t6\. Take out/.test(e.message) && !/t[78] is number/.test(e.message));
  await assert.rejects(make("s", row(6, { long_chain: "needed" })), /t6 is number 6/);
  await assert.rejects(make("s", row(3).map((t) => ({ ...t, deps: t.deps.length ? t.deps : ["t3"] }))), /in a loop/);
  await make("s", row(6, { long_chain: why }));
  await h.call("add_tasks", { swarm: "s", tasks: [task("more", undefined, { deps: ["t6"] })] });
  await assert.rejects(h.call("add_tasks", { swarm: "s", tasks: [task("side", undefined, { deps: ["t5"] })] }), /side is number 6/, "the reason holds for what is behind it, not for another branch");
  h.store.run("update tasks set state = 'done' where id = 's/t1'");
  await h.call("add_tasks", { swarm: "s", tasks: [task("side", undefined, { deps: ["t5"] })] });
});

test("a claim that proved wrong is counted: one of the two came back for a clash over that file", async () => {
  const h = hamlet(), sent = (ref: string, why: string, type = "task.sent-back"): void => h.store.event(type, ref, type === "checks.ended" ? { ok: false, failures: [why] } : { why });
  sent("s/a", "It no longer fits on main: these files conflict: x.js.");
  await h.call("create_swarm", { id: "s", goal: "g", tasks: [task("a", ["x.js", "y.js"], { apart: [...said("b"), ...said("c", "y.js")] }), task("b", ["x.js"], { apart: said("a") }), task("c", ["y.js"])] });
  sent("s/a", "It clashes with t/z, which lands before it: these files conflict: x.js."), sent("s/b", "It no longer fits on main: these files conflict: z.js."), sent("s/b", "Its checks failed over x.js");
  assert.deepEqual(apartFigures(h.store, 7), { claimed: 2, clashed: 0 }, "not one from before, with another task, over another file, or for another cause");
  sent("s/b", "It clashes with s/a-two, which lands before it: these files conflict: x.js."), sent("s/b", "It clashes with s/a, which lands before it: these files conflict: src/x.js, x.json.");
  assert.deepEqual(apartFigures(h.store, 7), { claimed: 2, clashed: 0 }, "a longer name is another");
  sent("s/b", "It clashes with s/a, which lands before it: these files conflict: x.js.");
  assert.deepEqual(apartFigures(h.store, 7), { claimed: 2, clashed: 1 });
  sent("s/c#1", "Main has moved, and your change no longer fits on it: y.js.", "checks.ended");
  assert.deepEqual(apartFigures(h.store, 7), { claimed: 2, clashed: 2 });
});
