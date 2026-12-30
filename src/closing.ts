// Asked when a builder is about to finish, by Claude Code's own Stop event. A command it left running holds its turn open, and only the
// builder can tell whether it is stuck, or wanted at all. So it is told once and decides. This never says that the work is done.
type Running = Readonly<{ id: string; type: string; status: string; command?: string; description?: string }>;

/** How long a turn stays open after the builder's closing words for a command that still runs (claude.ts). */
export const GRACE_MS = 3 * 60_000;
const LONG = 200;

/** What to tell a builder that closes with commands running, or null. `again` when it was told just before. */
export function stillRunning(tasks: readonly Running[], again: boolean): string | null {
  const mine = tasks.filter((t) => t.type === "shell" && t.status === "running");
  if (again || mine.length === 0) return null;
  const said = mine.map((t) => `- ${t.id}: ${(t.command ?? t.description ?? "").replace(/\s+/g, " ").trim().slice(0, LONG)}`).join("\n");
  return `You are finishing while this still runs in the background, and it holds your turn open:
${said}
Settle it now:
- You do not need its result: end it with TaskStop, then finish as you were about to.
- You need its result: read its output. If nothing has moved in it for a while, it hangs: end it with TaskStop and find out another way. If it moves, wait in this turn: run \`sleep 90\` as a command of its own, read the output again, and do so until it has ended, however often that takes.
Ending your turn is no way to wait here. ${GRACE_MS / 60_000} minutes after your closing words it is ended, and its result is lost.`;
}

/** What a builder hears whose command was ended because it closed again, so that it never counts on a result it does not have. */
export const ENDED = `What you left running in the background was ended, since ${GRACE_MS / 60_000} minutes went by after your closing words. You do not have its result. Say in your closing words what that leaves unproven, or run the part you need again and wait for it with \`sleep 90\` as told before. Then finish.`;

if (import.meta.main) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const { background_tasks: tasks = [], stop_hook_active: again = false } = JSON.parse(input), reason = stillRunning(tasks, again === true);
  if (reason !== null) console.log(JSON.stringify({ decision: "block", reason }));
}
