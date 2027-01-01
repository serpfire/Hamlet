// Jev, a small model that answers a question with a chance from 0 to 1 and writes no words. Code asks it where code alone cannot tell, and
// decides by the number: whether a failure was flaky (flaky.ts), and whether two items that are somewhat alike are one piece of work (alike.ts).
import { howToKeep, keyWhenAsked, OPENROUTER } from "./keys.ts";

/** What is asked: the facts, and yes-or-no questions about them by name, each with what a yes and a no mean. */
export type Asked = Readonly<{ state: unknown; questions: Readonly<Record<string, Readonly<{ type: "noul"; instructions: string; criteria: Readonly<{ true: string; false: string }> }>>> }>;

/** Said when there is no key to ask with. To keep none is a choice, and no fault. */
export class NoKey extends Error {}

/** Asks over OpenRouter, with the key kept for it (keys.ts), and gives the chance of a yes to each question, by its name. The key goes nowhere but the request's header. */
export async function chances(asked: Asked, signal: AbortSignal): Promise<Readonly<Record<string, number>>> {
  if (process.env.HARNESS_SHUT) throw new Error("Jev is not asked in an exam, where every use of a model is counted");
  const key = await keyWhenAsked(OPENROUTER);
  if (!key) throw new NoKey(`Jev has no key on this machine. To keep one, run this in a terminal: ${howToKeep(OPENROUTER)}`);
  const answer = await fetch("https://openrouter.ai/api/v1/systemone", {
    method: "POST", signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "jev-1.13", ...asked }),
  });
  if (!answer.ok) throw new Error(`Jev answered ${answer.status}: ${(await answer.text()).slice(0, 200)}`);
  const { answers } = ((await answer.json()) as any) ?? {};
  return Object.fromEntries(Object.keys(asked.questions).map((name) => {
    const sure = answers?.[name]?.noul;
    if (typeof sure !== "number" || !(sure >= 0 && sure <= 1)) throw new Error("Jev's answer holds no chance");
    return [name, sure];
  }));
}
/** The same for one question. */
export const chance = async (asked: Asked, question: string, signal: AbortSignal): Promise<number> => (await chances(asked, signal))[question];
