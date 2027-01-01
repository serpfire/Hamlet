// What a day with a new model comes to. It only advises. Every verdict is from paired.ts, so what luck would explain counts for nothing.
import type { Compared, PanelsCompared, PanelSide, Side } from "../exam.ts";
import type { Paired } from "../paired.ts";

/** The new model at one effort, against the old one on the same cases. An effort of null is the one its tool takes by itself. */
export type Level = Readonly<{ effort: string | null; got: Compared }>;
/** What was run to its end. What was not is null, or an empty list. */
export type Results = Readonly<{ old: string; new: string; first: Level | null; /** Hamlet against plain Claude Code, both on the new model. */ plain: Compared | null; levels: readonly Level[]; confirm: Readonly<{ effort: string | null; open: Compared; hidden: Compared }> | null; reviewers: PanelsCompared | null }>;
export type Advice = Readonly<{ do: "switch" | "keep" | "yours" | "confirm" | "unknown"; model: string; effort: string | null; why: string[] }>;

const KEYS = ["unsolved", "tokens", "minutes"] as const;
type Key = (typeof KEYS)[number];
/** Tokens this close to the best count as the same. */
const NEAR = 0.1;
/** A cheaper model that solved more than 5 in 100 fewer of all second tries is the owner's to weigh, also where luck could explain it. By simulation one that
    is a third cheaper and really solves 10 in 100 fewer is then advised 1 time in 4, and without this rule 3 times in 4. */
const LESS = 0.05;
/** What a day misses, by 1,000 made-up days for each of the two, on 40 open and 20 hidden cases. */
export const MISSED = "a model that solves 20 in 100 more at the same cost is found only about 1 time in 5, and one that solves 10 in 100 more about 1 time in 50";
const NOT_SHOWN = "That means not shown, and not that there is no gain", LUCK = "That may be luck, and it may be a real loss that so few tasks can't show";
const are = (c: Compared, state: "better" | "worse"): Key[] => KEYS.filter((k) => c[k].state === state);
/** One model has one name here, whatever window it was asked for with. */
const names = (all: readonly string[]): string[] => [...new Set(all.map((m) => m.replace(/\[[^\]]*\]$/, "")))].sort();

const at = (effort: string | null): string => (effort === null ? "at its usual effort" : `at ${effort} effort`);
const words = (keys: readonly Key[]): string => keys.map((k) => (k === "unsolved" ? "tasks solved" : k)).join(" and ");
const many = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : Math.round(n).toLocaleString("en"));
/** Tokens and minutes are compared by their logarithm, which tells nobody anything. */
const percent = (log: number): number => Math.round(100 * (Math.exp(log) - 1));
const moved = (p: Paired, what: string): string => { const n = percent(p.now - p.was); return n === 0 ? `as many ${what}` : `${Math.abs(n)}% ${n < 0 ? "fewer" : "more"} ${what}`; };
const side = (s: Side): string => `solved ${s.solved} of ${s.runs} with ${many(s.tokens)} tokens in ${many(s.minutes)} minutes`;
/** The share of all tries in these comparisons by which the new side solved fewer, and both sides' numbers. */
function solved(...all: readonly Compared[]): Readonly<{ less: number; told: string }> {
  const [was, now] = (["was", "now"] as const).map((n) => all.reduce((x, c) => ({ solved: x.solved + c[n].solved, runs: x.runs + c[n].runs }), { solved: 0, runs: 0 }));
  return { less: was.solved / was.runs - now.solved / now.runs, told: `${now.solved} of ${now.runs} against ${was.solved} of ${was.runs}` };
}
const hundred = (share: number): number => Math.min(100, Math.ceil(100 * share));
/** The smallest loss that these cases would most likely have shown. */
const least = (c: Compared): string => [c.unsolved.least === null ? "Too few of these tasks came out differently to show any loss in what is solved" : `Only a loss of ${hundred(c.unsolved.least)} tasks in 100 or more would most likely have been seen`,
  ...(["tokens", "minutes"] as const).flatMap((k) => (c[k].least === null ? [] : [`${percent(c[k].least!)}% more ${k}`]))].join(", or ");

/** What a comparison ended without, or nothing. */
export const without = ({ left }: Readonly<{ left: number }>): string => (left === 0 ? "" : left === 1 ? " 1 case is left out: one side or both gave no result for it." : ` ${left} cases are left out: one side or both gave no result for them.`);
/** Both sides of one comparison, with what it could have missed. */
export const told = (c: Compared, was: string, now: string): string => `${now} ${side(c.now)}, and ${was} ${side(c.was)}. For the same task that is ${moved(c.tokens, "tokens")} and ${moved(c.minutes, "minutes")}. ${least(c)}.`;
const panel = (s: PanelSide): string => `found ${s.found} of ${s.bugs} bugs${s.slight + s.unshown === 0 ? "" : `, pointed at the place of ${s.slight + s.unshown} more in a way that does not count`}, raised a false alarm on ${s.alarms} of ${s.clean} clean changes and used ${many(s.tokens)} tokens`;
const fewer = (p: Paired, what: string): string => (p.least === null ? `too few differed to show more ${what}` : `only ${hundred(p.least)} more ${what} in 100 would most likely have been seen`);
export const toldPanels = (c: PanelsCompared, model: string): string => `On ${model} the reviewers ${panel(c.now)}, and today's ${panel(c.was)}. Of the bugs, ${fewer(c.missed, "missed ones")}. Of the clean changes, ${fewer(c.alarms, "false alarms")}.`;

/** The level that is held against the old model: of those that do not solve clearly fewer and use about the fewest tokens, the one that solves most. */
export function pick(r: Results): Level | null {
  // The first step ran at today's effort. Where that is one of the five, the same tasks for all five are the fairer comparison.
  const all = [...r.levels, ...(r.first === null || r.levels.some((l) => l.effort === r.first!.effort) ? [] : [r.first])].filter((l) => l.got.unsolved.state !== "worse");
  const uses = (l: Level): number => l.got.tokens.now - l.got.tokens.was, fails = (l: Level): number => Math.round(1e6 * (l.got.unsolved.now - l.got.unsolved.was)), best = Math.min(...all.map(uses));
  return all.filter((l) => uses(l) <= best + Math.log(1 + NEAR)).sort((a, b) => fails(a) - fails(b) || uses(a) - uses(b))[0] ?? null;
}

/** Why this was no comparison of the two models that were asked for, by the names of those that the builders ran on, or null. */
function mixed(r: Results): string | null {
  const all = [r.first?.got, ...r.levels.map((l) => l.got), r.confirm?.open, r.confirm?.hidden].filter((c) => c !== undefined);
  const was = names(all.flatMap((c) => c.was.ran)), now = names([...all.map((c) => c.now), ...(r.plain === null ? [] : [r.plain.was, r.plain.now])].flatMap((s) => s.ran));
  for (const [who, ran] of [[r.old, was], [r.new, now]] as const) if (ran.length !== 1) return ran.length === 0 ? `Nobody knows which model the builders ran on for ${who}` : `${who} ran on more than one model: ${ran.join(" and ")}`;
  if (r.old !== r.new) return was[0] === now[0] ? `Both names led to one model, ${was[0]}, so nothing was compared` : null;
  return was[0] === now[0] ? null : `The name ${r.old} led to two models: ${was[0]} and ${now[0]}`;
}

/** What the numbers alone say, and the level they are about. */
function judge(r: Results): Readonly<{ do: Advice["do"]; level: Level | null; first: string }> {
  const level = r.confirm === null ? pick(r) : levelOf(r, r.confirm.effort), say = (what: Advice["do"], first: string) => ({ do: what, level, first });
  if (level === null) return say("keep", `${r.new} solved clearly fewer tasks at every effort that was tried`);
  const who = `${r.new} ${at(level.effort)}`, gain = are(level.got, "better"), lost = are(level.got, "worse"), dearer = gain.includes("unsolved") && lost.length > 0;
  const yours = (c: Compared): string => `${who} solves more and costs more, so this is yours to weigh: ${c.now.solved} of ${c.now.runs} solved against ${c.was.solved} of ${c.was.runs}, for ${moved(c.tokens, "tokens")} and ${moved(c.minutes, "minutes")}`;
  if (gain.length === 0) return say("keep", `${who}, the best that was tried, was not clearly better in anything. ${NOT_SHOWN}: ${MISSED}`);
  if (lost.length > 0 && !dearer) return say("keep", `${who} was clearly better in ${words(gain)} and clearly worse in ${words(lost)}`);
  if (r.confirm === null) return dearer ? say("yours", `${yours(level.got)}. That is not confirmed yet`) : say("confirm", `${who} looks better in ${words(gain)}. That is not confirmed yet`);
  // Few cases are hidden and each is asked once, so they seldom show a gain by themselves. It is enough that theirs goes the same way.
  const { open, hidden } = r.confirm, again = gain.filter((k) => open[k].state === "better" && hidden[k].now < hidden[k].was), worse = KEYS.filter((k) => [open, hidden].some((c) => c[k].state === "worse"));
  if (again.length === 0) return say("keep", `${who} looked better in ${words(gain)}, and that did not come back when it was tried again. ${NOT_SHOWN}: ${MISSED}`);
  if (worse.length === 0 && !dearer) {
    // So few tasks seldom show clearly that a cheaper model solves less. So what they lean to counts as well, whatever luck could explain.
    const all = solved(open, hidden), leans = ([["open", open], ["hidden", hidden]] as const).filter(([, c]) => solved(c).less > 0.02).map(([half, c], i) => `of the ${half} ${i === 0 ? "tasks" : "ones"}: ${solved(c).told}`);
    if (all.less > LESS + 1e-9) return say("yours", `${who} was clearly better in ${words(again)} and solved fewer, so this is yours to weigh: ${all.told} on the second try, open and hidden tasks together, for ${moved(open.tokens, "tokens")} and ${moved(open.minutes, "minutes")}. ${LUCK}`);
    return say("switch", `${who} was clearly better in ${words(again)}, and again on the second try, and clearly worse in nothing${leans.length > 0 ? `. But it solved fewer ${leans.join(", and ")}. ${LUCK}` : ""}`);
  }
  return again.includes("unsolved") && !worse.includes("unsolved") ? say("yours", yours(open)) : say("keep", `${who} was clearly better in ${words(again)}${worse.length > 0 ? `, and on the second try clearly worse in ${words(worse)}` : `, and before that clearly worse in ${words(lost)}`}`);
}
export const levelOf = (r: Results, effort: string | null): Level | null => [...r.levels, ...(r.first === null ? [] : [r.first])].find((l) => l.effort === effort) ?? null;

/** What stands beside any advice: both sides' numbers, what they could have missed, plain Claude Code, and what is still open. */
function always(r: Results, level: Level | null): string[] {
  const l = level ?? r.first ?? r.levels[0], who = l && `${r.new} ${at(l.effort)}`, plain = r.plain?.unsolved.state;
  const missing = [...(r.first === null ? ["the first look, with plain Claude Code beside it"] : []), ...(r.levels.length === 0 ? ["the five efforts"] : []), ...(r.confirm === null ? ["the second try, with the hidden cases"] : []), ...(r.reviewers === null ? ["the new model as reviewer"] : [])];
  return [
    ...(l ? [told(l.got, r.old, who!) + without(l.got)] : []), ...(r.confirm === null ? [] : [`On the second try ${told(r.confirm.open, r.old, who!)}${without(r.confirm.open)}`, `On the hidden cases ${told(r.confirm.hidden, r.old, who!)}${without(r.confirm.hidden)}`]),
    ...(r.plain === null ? [] : [`${plain === "better" ? "Plain Claude Code on the new model solved clearly fewer than Hamlet" : plain === "worse" ? "Plain Claude Code on the new model solved clearly more than Hamlet" : "Plain Claude Code on the new model did as well as Hamlet, as far as these tasks can show"}. ${told(r.plain, "plain Claude Code", "Hamlet")}${without(r.plain)}`]),
    ...(missing.length === 0 ? [] : [`Not run, or not to its end: ${missing.join(", ")}.`]),
  ];
}

/** Whether the builders should go over to the new model, and at which effort. */
export function advise(r: Results): Advice {
  const none = (first: string): Advice => ({ do: "unknown", model: r.old, effort: null, why: [`${first}.`, ...always(r, null)] });
  if (r.first === null && r.levels.length === 0) return none("Neither of the first two steps has ended yet");
  const fault = mixed(r), said = judge(r), keep = (first: string): Advice => ({ do: "keep", model: r.old, effort: null, why: [`${first}.`, ...always(r, said.level)] });
  if (fault !== null) return none(fault);
  // A rehearsal. What the numbers alone would have said shows whether the routine can be trusted, so it is not kept quiet.
  if (r.old === r.new) return keep(`This is the model in use against itself, so there is nothing to switch to. ${said.do === "keep" ? "The numbers say so too" : `By the numbers alone the answer would have been "${said.do}". ${said.first}`}`);
  return said.do === "keep" ? keep(said.first) : { do: said.do, model: r.new, effort: said.level!.effort, why: [`${said.first}.`, ...always(r, said.level)] };
}

/** Whether the reviewers should. The bank gives no verdict on tokens, only their sum, so they have to be a tenth fewer. `others` counts the models
    of reviewers on another provider than Claude, which stay as they are on both sides. */
export function adviseReviewers(r: Results, others = 0): Readonly<{ do: "switch" | "keep" | "unknown"; why: string[] }> {
  const c = r.reviewers;
  if (c === null) return { do: "unknown", why: ["The new model was not tried as reviewer, or not to the end."] };
  const was = names(c.was.ran), now = names(c.now.ran), same = was.join() === now.join(), end = (what: "switch" | "keep" | "unknown", first: string) => ({ do: what, why: [`${first}.`, `${toldPanels(c, r.new)}${without(c)} The hidden changes were not read.`] });
  if (was.length === 0 || now.length === 0) return end("unknown", "Nobody knows which model answered");
  if (now.length > 1 + others) return end("unknown", `The new side ran on more than one model: ${now.join(" and ")}`);
  if (same) return r.old === r.new ? end("keep", "This is one model against itself, so there is nothing to switch to") : end("unknown", `Today's reviewers run on ${now.join(" and ")} already, so nothing was compared`);
  const worse = [...(c.missed.state === "worse" ? ["miss clearly more"] : []), ...(c.alarms.state === "worse" ? ["raise clearly more false alarms"] : [])];
  const gain = [...(c.missed.state === "better" ? ["miss clearly less"] : []), ...(c.alarms.state === "better" ? ["raise clearly fewer false alarms"] : []), ...(c.now.tokens < (1 - NEAR) * c.was.tokens ? ["use over a tenth fewer tokens"] : [])];
  if (worse.length > 0) return end("keep", `On the new model the reviewers ${worse.join(" and ")}`);
  return gain.length === 0 ? end("keep", `No gain was shown. ${NOT_SHOWN}`) : end("switch", `On the new model the reviewers ${gain.join(" and ")}, and do nothing clearly worse`);
}
