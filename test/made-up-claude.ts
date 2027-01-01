// For tests that start what starts `claude`. The real one may never answer there, so a folder that holds a real claude or codex leaves PATH,
// and all else in such a folder is linked beside the made-up one.
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MODELS = ["claude", "codex"];
/** The folders on a PATH in which one of them is found. */
export const modelsOn = (path: string): string[] => path.split(":").filter((p) => p.startsWith("/") && MODELS.some((f) => existsSync(join(p, f))));

/** Makes `bin` the only such folder on this program's PATH. Its claude is `script`. */
export function onlyMadeUp(bin: string, script = "#!/bin/sh\nexit 1\n"): void {
  const all = (process.env.PATH ?? "").split(":").filter((p) => p.startsWith("/") && existsSync(p)), real = modelsOn(all.join(":"));
  mkdirSync(bin, { recursive: true }), writeFileSync(join(bin, "claude"), script, { mode: 0o755 });
  for (const p of real) for (const f of readdirSync(p)) if (!MODELS.includes(f) && !existsSync(join(bin, f))) symlinkSync(join(p, f), join(bin, f));
  process.env.PATH = [bin, ...all.filter((p) => !real.includes(p))].join(":");
}
