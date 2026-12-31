import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claudeArgs } from "../src/claude.ts";
import { codexArgs } from "../src/codex.ts";
import type { WorkerCall } from "../src/ports.ts";
import { readProject } from "../src/project.ts";

const call = (mode: WorkerCall["mode"]) => ({ attempt: "s/a#1", mode, cwd: "/w", prompt: "", session: null, schema: {} }) as unknown as WorkerCall;
const claude = (mode: WorkerCall["mode"], sites?: string[]) => {
  const args = claudeArgs(call(mode), false, { toolsUrl: () => "", sites });
  return { tools: args[args.indexOf("--tools") + 1], ...JSON.parse(args[args.indexOf("--settings") + 1]) };
};

test("a builder may read the listed sites and no others; without context-mode the orchestrator may read their pages, and a reviewer has no internet", () => {
  const build = claude("build", ["nodejs.org"]);
  assert.deepEqual([build.sandbox.network, build.tools.includes("WebFetch"), build.permissions.allow.at(-1)], [{ allowedDomains: ["nodejs.org"] }, true, "WebFetch(domain:nodejs.org)"]);
  for (const other of [claude("build"), claude("review", ["nodejs.org"])]) assert.deepEqual([other.sandbox.network, /WebFetch/.test(JSON.stringify(other))], [undefined, false]);
  const lead = claude("orchestrate", ["nodejs.org"]);
  assert.deepEqual([lead.sandbox.network, lead.permissions.allow.filter((a: string) => a.startsWith("WebFetch"))], [undefined, ["WebFetch(domain:nodejs.org)"]], "its commands reach nothing");
  const codex = codexArgs("build", ["nodejs.org"]).join(" ");
  assert.match(codex, /network=\{enabled=true,mode="limited",domains=\{"nodejs\.org"="allow"\}\}/);
  assert.match(codex, /features\.network_proxy\.enabled=true/);
  for (const args of [codexArgs("build"), codexArgs("review", ["nodejs.org"])]) assert.match(args.join(" "), /network=\{enabled=false\}\}$/);
});

test("no Codex agent gets the apps connected to the owner's ChatGPT account, whatever its role and sites", () => {
  for (const mode of ["build", "review", "orchestrate"] as const) for (const sites of [[], ["nodejs.org"]]) {
    const args = codexArgs(mode, sites), at = args.indexOf("features.apps=false");
    assert.deepEqual([args[at - 1], args.filter((a) => a.startsWith("features.apps")).length], ["-c", 1], `${mode} with ${sites.length} sites`);
  }
});

test("the list takes exact hosts alone, so one entry never opens more than one site", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "internet-")), file = join(dir, "harness.json");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const read = (internet: unknown) => (writeFileSync(file, JSON.stringify({ name: "t", repo: "r", work: "w", internet })), readProject(file));
  assert.deepEqual(read(["nodejs.org"]).internet, ["nodejs.org"]);
  for (const bad of ["*", "*.org", "https://nodejs.org", "1.1.1.1", "localhost", 5]) assert.throws(() => read([bad]), /is not one site's exact host/);
  assert.throws(() => read("nodejs.org"), /internet/);
});
