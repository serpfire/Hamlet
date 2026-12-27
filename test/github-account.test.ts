// The owner's GitHub sign-in is read from gh by this process alone, and a failure is said without what gh printed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { githubAccount } from "../src/github-account.ts";
import { readProject } from "../src/project.ts";

const TOKEN = "gho_thisIsNoRealSignIn0000000000000000";

test("the sign-in is asked for once in ten minutes, and a failure is said once, without what gh printed", () => {
  let now = 0, asked = 0, answer: () => string = () => `${TOKEN}\n`;
  const said: (string | null)[] = [], { token } = githubAccount((w) => said.push(w), () => (asked += 1, answer()), () => now);
  assert.deepEqual([token(), token(), asked], [TOKEN, TOKEN, 1]);
  now = 11 * 60_000;
  answer = () => { throw Object.assign(new Error(`Command failed ${TOKEN}`), { stdout: TOKEN, stderr: "no oauth token found\nmore" }); };
  assert.deepEqual([token(), token()], [null, null]);
  assert.deepEqual(said, ["Hamlet could not read the GitHub sign-in on this machine: no oauth token found. Run gh auth login there."]);
  answer = () => "not a token at all";
  assert.equal(token(), null);
  answer = () => TOKEN;
  assert.equal(token(), TOKEN);
  assert.equal(said.at(-1), null);
});

test("the settings name it, and GitHub's hosts stay out of the sites that agents reach directly", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "account-")), file = join(dir, "harness.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (more: object) => (writeFileSync(file, JSON.stringify({ name: "t", repo: "r", work: "w", ...more })), readProject(file));
  assert.deepEqual([read({}).githubAccount, read({ githubAccount: true }).githubAccount], [false, true]);
  assert.throws(() => read({ githubAccount: "yes" }), /githubAccount is not true or false/);
  for (const githubAccount of [false, true]) assert.throws(() => read({ githubAccount, internet: ["github.com"] }), /would let a builder post there/);
});
