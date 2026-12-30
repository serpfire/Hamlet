import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { agentProblems, instructions } from "../src/agents.ts";
import { start } from "../src/service.ts";

/** A copy of Hamlet's own files to edit, and a project's folder for its additions. */
function rig(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "agents-")), own = join(dir, "own"), agents = join(dir, "agents");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(import.meta.dirname, "../agents"), own, { recursive: true }), mkdirSync(agents);
  return { dir, own, project: { agents }, edit: (name: string, from: string, to: string) => writeFileSync(join(own, name), readFileSync(join(own, name), "utf8").replace(from, () => to)) };
}
const VALUES = { how_to_search: "SEARCH $& {{code_rules}}", code_rules: "- RULE" };

test("an agent is told its file without the note, and an edit or an addition counts at once and after what stands there", (t) => {
  const { own, project, edit } = rig(t), read = (): string => instructions("builder", project, VALUES, "\nMORE", own);
  assert.deepEqual(agentProblems(project, own), []);
  assert.match(read(), /^You are one agent in a swarm\.[^]*\n- SEARCH \$& \{\{code_rules\}\}\n- RULE\n[^]*\nMORE$/);
  edit("builder.md", "You are one agent in a swarm.", "You are a careful builder.");
  writeFileSync(join(project.agents, "builder.md"), "<!-- ours -->\n- Prices are in cents: {{ price }}, {{focus}}.\n");
  assert.match(read(), /^You are a careful builder\.[^]*\nMORE\n\nThis project adds the following\.[^\n]*\n- Prices are in cents: \{\{ price \}\}, \{\{focus\}\}\.$/);
  writeFileSync(join(project.agents, "code-rules.md"), "- No semicolons.");
  assert.match(instructions("code-rules", project, {}, "", own), /^- Write nothing twice\.[^]*\n- This project adds the rules below\.[^\n]*\n- No semicolons\.$/);
});

test("a mark with nothing to say takes its line with it", (t) => {
  const { own, project } = rig(t), values = { focus: "F", code_rules: "- R", how_to_search: "S", allowed_checks: "C", one_line_summary: "- O", what_people_would_see: "", written_by_hamlet: "", asked_of_this_one: "" };
  assert.match(instructions("reviewer", project, values, "", own), /\n- O\n- Work that breaks[^\n]*\n- R\n- Descriptions/);
});

test("a file that broke after the start is said once each time, and the text from before is used until it is mended", (t) => {
  const { own, project, edit } = rig(t), said = t.mock.method(console, "error", () => {}), read = (): string => instructions("builder", project, VALUES, "", own);
  // Nothing has used it when it breaks: the start alone has read it.
  assert.deepEqual(agentProblems(project, own), []);
  edit("builder.md", "- {{how_to_search}}", "- {{how_to_serch}}");
  assert.match(read(), /\n- SEARCH /), read();
  assert.equal(said.mock.callCount(), 1, "said once, not at every use");
  edit("builder.md", "{{how_to_serch}}", "{{how_to_search}} Be brief.");
  assert.match(read(), /Be brief\./);
  edit("builder.md", "{{how_to_search}}", "{{how_to_serch}}"), read();
  assert.equal(said.mock.callCount(), 2, "the same mistake made again is said again");
  edit("builder.md", "{{how_to_serch}}", "{{how_to_search}}");
  mkdirSync(join(project.agents, "builder.md"));
  assert.doesNotMatch(read(), /This project adds/);
  assert.equal(said.mock.callCount(), 3, "a project's file that cannot be read");
});

test("the start names a file that is broken, empty, gone or cannot be read", (t) => {
  const { own, project, edit } = rig(t);
  edit("builder.md", "- {{how_to_search}}", "- {{how_to_serch}}"), writeFileSync(join(own, "code-rules.md"), "<!-- only a note -->\n"), rmSync(join(own, "reviewer.md")), mkdirSync(join(project.agents, "orchestrator.md"));
  const faults = agentProblems(project, own);
  assert.equal(faults.length, 4);
  assert.match(faults.join("\n"), /builder\.md: \{\{how_to_search\}\} is gone[^]*\{\{how_to_serch\}\} is not a mark/);
  for (const word of [/code-rules\.md: it is empty/, /reviewer\.md: ENOENT/, /orchestrator\.md: EISDIR/]) assert.ok(faults.some((f) => word.test(f)), String(word));
});

test("a project's file under a name no agent has stops the start, and says which names there are", async (t) => {
  const { dir, project } = rig(t);
  writeFileSync(join(dir, "harness.json"), JSON.stringify({ name: "t", repo: "repo", work: "work" })), writeFileSync(join(project.agents, "reviewers.md"), "- x");
  await assert.rejects(start(join(dir, "harness.json")), /reviewers\.md: no agent has that name\. Use one of orchestrator\.md, builder\.md/);
});
