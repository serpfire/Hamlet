// What lies behind a count: the events that made it up, put together by the reason each one gives. The orchestrator reads it to
// find what costs the most, so each reason comes with how often it came up and some of its events in full.
import type { Row } from "./store.ts";

const GROUPS = 4, EXAMPLES = 3, LONG = 250;

export type Cause = Readonly<{ name: string; times: number; examples: readonly string[] }>;

/** The words an event gives as its reason, without the lines that every one of its kind begins with. */
function reasonOf(data: Row): string {
  const said = data.why ?? data.send ?? data.stuck ?? data.failures?.[0] ?? data.items?.[0]?.ask ?? data.problem ?? "", text = String(said), at = text.indexOf("[finding ");
  return at > 0 ? text.slice(at) : text;
}

/** The same reason reads the same whatever file, number or commit it names. */
const alike = (text: string): string => text.trim().split(/[\n:;]|\. /)[0].toLowerCase().replace(/\([^)]*\)|"[^"]*"/g, " ").replace(/\S*[/\d]\S*/g, " ").replace(/\b(a|an|the|is|are)\b/g, " ").replace(/\bfindings\b/g, "finding").replace(/[^a-z' -]+/g, " ").trim().split(/\s+/).slice(0, 8).join(" ");

function nameOf(r: Row, data: Row): string {
  if (r.type === "finding.raised") return `found by the ${data.reviewer} reviewer`;
  if (r.type === "message.sent") return "questions about a plan";
  if (r.type === "check.flaky") return r.ref;
  if (r.type === "decision.open" && data.part) return `about ${data.part}`;
  return alike(data.send ? "a review sent it back" : reasonOf(data)) || "no reason given";
}

/** `rows` are events, the newest first. One that has `says` is shown in those words. */
export function causesOf(rows: readonly Row[], most = GROUPS): Cause[] {
  const all = rows.map((r) => ({ r, data: JSON.parse(r.data) as Row }));
  return [...Map.groupBy(all, ({ r, data }) => nameOf(r, data))].sort(([, a], [, b]) => b.length - a.length).slice(0, most).map(([name, of]) => ({
    name, times: of.length, examples: of.slice(0, EXAMPLES).map(({ r, data }) => (r.says ?? `${r.ref}: ${data.file ? `${data.file}: ` : ""}${reasonOf(data) || r.data}`).replace(/\s+/g, " ").slice(0, LONG)),
  }));
}
