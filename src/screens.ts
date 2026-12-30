// What a builder is told about work on a screen, and when. A plan that names a screen's files brings all of it with the
// brief. A quick change names no file, so it is told in a line which files make it one, and its first look at a page brings
// the rest.
import { instructions } from "./agents.ts";
import { asleep } from "./awake.ts";
import { showsOn, STEERED, steered } from "./ports.ts";
import type { Project } from "./project.ts";
import type { Store } from "./store.ts";
import { markOf } from "./undrawn.ts";

/** The owner shapes a screen while it is being built, and not once it is finished. */
const NOTHING_SEEN = `The planner says that nobody can see a difference from this task yet. Keep it so: touch no template, style or text. One look, to see that a page it feeds still works, is enough, and there is nothing to ask the owner. A second reader checks this afterwards. If something visible does have to change, say so to the orchestrator before you build it.`;
const WITH_OWNER = `The owner is there now, and wants a say in how this screen looks and feels while you work on it.
- As soon as it stands with real content, and before you polish it, show it with ask_on_screen: what it is, and the one to three things about its look that are really open. The owner opens it live, so what you change shows at once.
- Go on with everything else meanwhile. What the owner says reaches you as messages: take it as the direction for the look, and do not argue it.
- When you have done all you can, stop. The harness waits for the owner where something is still open. Show it again only when a change the owner asked for could be meant in two ways.`;
const WITHOUT_OWNER = "The owner is asleep, so settle how this screen looks and feels yourself, by the screens around it. Do not ask about it and do not wait.";

/** How many looks the check asks for, in the words of what it measures: `problems` in look.ts for the number, and for when one is
    enough `small` and `drawn` in ports.ts, `drawsTheSame` in repo.ts and the planner's mark in undrawn.ts. */
function howMany({ preview, small }: Project): string {
  const { looks, behind } = preview!;
  if (looks < 2) return "When you stop, code checks that you looked at the screen as you leave it. Your work comes back when you did not.";
  return `When you stop, code checks your looks, and your work comes back when they fall short. You have to have looked at the screen as you leave it, and at ${looks} different versions of it or more.
One look is enough when code can tell that nothing drawn has changed, which it can only for these:
- a component in which only the scripts changed, and they bring in no component, style or picture that was not there before
- a new component that no page loads yet
- a plain script that only calculates: no word, style, or format of a number or date in what changed${behind.length > 0 ? `\n- files under ${behind.join(" or ")}` : ""}${small.lines > 0 ? `\n- a small change: at most ${small.lines} changed lines in ${small.files} files, tests included, and none of them a guarded file` : ""}
When yours is none of these and still nobody can see a difference, do not touch the design to make a second version. Before you stop, tell the orchestrator with ask_lead why nobody can see one, and ask it to mark your task with draws_nothing. A second reader checks that, and one look is enough then.`;
}

/** Whether a plan may change anything, so that its files say nothing about screens. */
const open = (files: readonly string[]): boolean => files.includes("**");

function section(store: Store, project: Project, task: string, files: readonly string[]): string {
  const { about, guides } = project.preview!, unseen = markOf(store, task) !== null;
  return [instructions("screen-builder", project), ...(unseen ? [NOTHING_SEEN] : [howMany(project), asleep(store) ? WITHOUT_OWNER : WITH_OWNER]), ...(about ? [about] : []), ...guides.map((g) => `Read ${g} first. It says what good design is here.`), ...(steered(files, project) ? [STEERED] : [])].join("\n\n");
}

/** What the brief says of screens: all of it, the line for a plan that names no file, or null. */
export function screenBrief(store: Store, project: Project, task: string, files: readonly string[]): string | null {
  if (project.preview === null) return null;
  if (files.some((f) => showsOn(f, project.preview))) return section(store, project, task, files);
  if (!open(files)) return null;
  return `If you change a file under ${project.preview.paths.join(" or ")} that is not a test, it changes a screen, whatever your brief says. Then you have to open the page with the look tool before you finish, as your work leaves it: work on a screen that was not looked at is sent back. Open it before you start too, since your first look also brings the rules for screens. When you change no such file, none of this is for you.`;
}

/** What the first look of such a task brings, once for each session, since a fresh one that took over never read it. */
export function screenLook(store: Store, project: Project, work: Readonly<{ task: string; attempt: string; session: string | null; files: readonly string[] }>): string | null {
  const { task, attempt, session, files } = work, key = `screen-told.${attempt}`, now = session ?? "none";
  if (project.preview === null || !open(files) || files.some((f) => showsOn(f, project.preview)) || store.setting(key) === now) return null;
  store.set(key, now);
  return section(store, project, task, files);
}
