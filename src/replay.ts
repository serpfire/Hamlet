// replay <harness.json> <commit>...: runs the project's reviewers on past commits, for comparing them with what was
// really wrong. Prints one JSON line per commit. The commit's own message is given as a claim, as in a real review.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentProblems } from "./agents.ts";
import { Checks } from "./checks.ts";
import { claudeWorker } from "./claude.ts";
import { codexWorker } from "./codex.ts";
import { Engine } from "./engine.ts";
import { readProject } from "./project.ts";
import { Repo } from "./repo.ts";
import { Reviews } from "./review.ts";
import { Store } from "./store.ts";

const [file, ...shas] = process.argv.slice(2);
if (!file || shas.length === 0) {
  console.error("usage: node src/replay.ts <harness.json> <commit>...");
  process.exit(2);
}
const given = readProject(file), faults = agentProblems(given);
if (faults.length > 0) throw new Error(`The agents' instructions:\n${faults.join("\n")}`);
const project = { ...given, work: mkdtempSync(join(tmpdir(), "replay-")) };
const store = new Store(join(project.work, "replay.db"), Date.now);
const engine = new Engine(store, project.rules);
const repo = new Repo(project);
const toolsUrl = (): string => "http://127.0.0.1:9/none";
const reviews = new Reviews(engine, repo, new Checks(store, repo), { claude: claudeWorker({ toolsUrl }), codex: codexWorker({ toolsUrl }) }, () => () => {});

for (const given of shas) {
  const sha = await repo.git(project.repo, "rev-parse", `${given}^{commit}`);
  const files = await repo.diff(`${sha}^`, sha);
  const cwd = await repo.at(`replay-${sha.slice(0, 12)}`, sha);
  try {
    const about = await repo.git(project.repo, "log", "-1", "--format=%B", sha);
    const findings = await reviews.first(`replay-${sha.slice(0, 12)}-${Date.now()}`, sha, about, files, false, cwd, AbortSignal.timeout(project.rules.turnMs));
    console.log(JSON.stringify({ sha, findings }));
  } catch (error) {
    // A review that did not finish is reported as such, never as a clean one.
    console.log(JSON.stringify({ sha, error: (error as Error).message }));
    process.exitCode = 1;
  } finally {
    await repo.drop(cwd);
  }
}
store.close();
