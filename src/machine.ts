// How much memory this machine has free. What it can carry is in zone.ts.
import { execFile } from "node:child_process";
import { freemem, totalmem } from "node:os";
import { readFileSync } from "node:fs";

/** The share of memory that can be used now. Each system says it its own way. */
export function freeShare(): Promise<number> {
  if (process.platform === "linux") {
    const at = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(readFileSync("/proc/meminfo", "utf8"))?.[1]);
    return Promise.resolve(at("MemAvailable") / at("MemTotal"));
  }
  if (process.platform !== "darwin") return Promise.resolve(freemem() / totalmem());
  return new Promise((resolve, reject) => execFile("/usr/sbin/sysctl", ["-n", "kern.memorystatus_level"], (error, out) => (error ? reject(error) : resolve(Number(out) / 100))));
}
