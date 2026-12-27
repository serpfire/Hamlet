import assert from "node:assert/strict";
import { test } from "node:test";
import { issues, priorityOf } from "../src/issues.ts";
import { ranked } from "../src/order.ts";

const issue = (number: number, more: object = {}) => ({ number, title: `Issue ${number}`, body: "Do it", url: `https://github.com/o/r/issues/${number}`, state: "OPEN", stateReason: null, closedAt: null, updatedAt: "2026-01-01T00:00:00Z",
  authorAssociation: "OWNER", author: { login: "me" }, issueType: null, assignees: { nodes: [] }, labels: { nodes: [] }, parent: null, subIssues: { totalCount: 0 }, blockedBy: { nodes: [] }, comments: { nodes: [] }, subs: { nodes: [] }, ...more });
type Issue = ReturnType<typeof issue>;

/** Stands in for gh: gives the open issues two to a page, and keeps what it was asked to change. */
function fake(all: Issue[]) {
  const told: string[][] = [];
  const source = issues("/repo", async (command, args) => {
    assert.equal(command, "gh");
    if (args[0] === "repo") return JSON.stringify({ owner: { login: "o" }, name: "r" });
    if (args[0] !== "api") return (told.push([...args]), args[1] === "create" ? "https://github.com/o/r/issues/9\n" : "");
    const given = Object.fromEntries(args.filter((a) => /^\w+=/.test(a)).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
    if (given.number) return JSON.stringify({ data: { repository: { issue: all.find((i) => i.number === Number(given.number)) ?? null } } });
    const open = all.filter((i) => i.state === "OPEN"), from = Number(given.after ?? 0);
    return JSON.stringify({ data: { repository: { issues: { totalCount: open.length, pageInfo: { hasNextPage: from + 2 < open.length, endCursor: String(from + 2) }, nodes: open.slice(from, from + 2) } } } });
  });
  return { source, told };
}

test("every page is read, and one that waits on an open issue is not ready", async () => {
  const { source } = fake([issue(1), issue(2, { blockedBy: { nodes: [{ number: 1, title: "", state: "OPEN" }] } }), issue(3, { blockedBy: { nodes: [{ number: 8, title: "", state: "CLOSED" }] } }), issue(4), issue(5)]);
  assert.deepEqual((await source.list()).map((i) => i.id), ["1", "3", "4", "5"]);
  assert.deepEqual([(await source.page!()).total, (await source.page!()).lacks], [4, null]);
});

test("what an outsider wrote says so and is never started unasked", async () => {
  const { source } = fake([issue(1), issue(2, { authorAssociation: "NONE", author: { login: "stranger" } })]);
  assert.match((await source.get("2")).note, /written by stranger, who cannot push here/);
  assert.deepEqual((await source.pieces!()).map((p) => p.id), ["1"]);
  assert.equal((await source.read!("2") as { authorCanPush: boolean }).authorCanPush, false);
});

test("the issue that lets most others start comes first", async () => {
  const on = (n: number) => ({ blockedBy: { nodes: [{ number: n, title: "", state: "OPEN" }] } });
  const { source } = fake([issue(1), issue(2), issue(3, on(2)), issue(4, on(2))]);
  assert.deepEqual(ranked(await source.pieces!(), []).next.map((n) => n.id), ["2", "1"]);
});

test("a label gives the priority, and none is the middle", () => {
  assert.deepEqual([["P0"], ["bug", "priority-3"], ["priority: high"], ["pretty"], []].map(priorityOf), [0, 3, 1, 2, 2]);
});

test("an epic is read with all that is inside it", async () => {
  const kid = (n: number) => ({ number: n, title: "", state: "OPEN", closedAt: null });
  const { source } = fake([issue(1, { subIssues: { totalCount: 2 }, subs: { nodes: [kid(2), kid(3)] } }), issue(2, { parent: { number: 1, state: "OPEN" } }), issue(3, { parent: { number: 1, state: "OPEN" }, state: "CLOSED", closedAt: "2026-01-02T00:00:00Z" })]);
  assert.deepEqual((await source.inside!(["1"])).map((p) => [p.id, p.parent, p.closed]), [["1", null, false], ["2", "1", false], ["3", "1", true]]);
});

test("a start assigns the issue, landing closes it once, and an address is refused", async () => {
  const { source, told } = fake([issue(1), issue(2, { state: "CLOSED" })]);
  await source.tell("1", "started", "");
  await source.tell("1", "landed", "It is live");
  await source.tell("2", "landed", "It is live");
  assert.deepEqual(told, [["issue", "edit", "1", "--add-assignee", "@me"], ["issue", "close", "1", "--reason", "completed", "--comment", "It is live"]]);
  await assert.rejects(source.tell("https://github.com/x/y/issues/1", "landed", ""), /not the number of an issue/);
  await assert.rejects(source.get("7"), /no issue 7/);
  assert.equal(await source.file!({ kind: "bug", title: "T", body: "B", label: "" }), "9");
});
