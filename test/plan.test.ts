import assert from "node:assert/strict";
import { test } from "node:test";
import { chainLengths, pathsOverlap, planProblems, type TaskPlan } from "../src/plan.ts";

const task = (key: string, deps: string[] = [], files = [`src/${key}.ts`]): TaskPlan => ({ key, title: key, brief: `do ${key}`, deps, files, checks: ["true"] });

test("a good plan has no problems", () => {
  assert.deepEqual(planProblems([task("a"), task("b", ["a"]), task("c", ["a"])]), []);
});

test("every problem is reported in one reply", () => {
  const problems = planProblems([{ ...task("a"), checks: [] }, { ...task("b", ["nope"]), files: ["/etc/x"] }, { ...task("Bad Key"), brief: " " }]);
  for (const part of ["a: no check", "b: depends on nope", "b: \"/etc/x\"", "a key is lowercase", "the brief is empty"]) {
    assert.ok(problems.some((p) => p.includes(part)), `${part} in ${problems.join(" / ")}`);
  }
});

test("a loop is named", () => {
  assert.match(planProblems([task("a", ["b"]), task("b", ["a"]), task("c")]).join(), /loop: a, b$/);
});

test("two tasks that could run together may not share a file; ordered ones may", () => {
  assert.match(planProblems([task("a", [], ["src/x/**"]), task("b", [], ["src/x/y.ts"])]).join(), /a and b could run together/);
  assert.deepEqual(planProblems([task("a", [], ["src/x/**"]), task("m", ["a"]), task("b", ["m"], ["src/x/y.ts"])]), []);
});

test("overlap follows folders, not name prefixes", () => {
  assert.equal(pathsOverlap("src/a/**", "src/ab.ts"), false);
  assert.equal(pathsOverlap("src/**", "src/a/**"), true);
  assert.equal(pathsOverlap("**", "x"), true);
});

test("the longest chain ranks highest", () => {
  const chains = chainLengths([task("a"), task("b", ["a"]), task("c", ["b"]), task("z")]);
  assert.deepEqual([chains.get("a"), chains.get("b"), chains.get("c"), chains.get("z")], [3, 2, 1, 1]);
});
