// harness <harness.json> [port]: runs the service until it is told to stop. The link that opens the UI is printed and
// kept beside its key, so it can be opened again without being typed.
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readProject } from "./project.ts";
import { start } from "./service.ts";

const [file, port] = process.argv.slice(2);
if (!file) {
  console.error("usage: node src/main.ts <harness.json> [port]");
  process.exit(2);
}
const service = await start(file, { port: Number(port ?? 7340) });
const link = join(process.env.HARNESS_HOME ?? join(homedir(), ".harness"), `${readProject(file).name}.url`);
writeFileSync(link, service.url, { mode: 0o600 });
console.log(`harness is running on port ${service.port}. Its link is in ${link}`);
service.warm().catch((error) => console.error("the lists for the Work page could not be read ahead:", error));
let stopping: Promise<void> | null = null;
const stop = (): void => void (stopping ??= service.stop().then(() => process.exit()));
// Where one is sent to all that runs together, start.sh passes on what came here too, so a second one is no wish for haste. A second Control-C is, and ends it at once.
process.on("SIGTERM", stop);
process.once("SIGINT", stop);
