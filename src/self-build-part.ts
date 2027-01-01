// Hamlet builds a change to itself, where it is installed as a clone of its own repository: what the service and the page have of it. What
// becomes of a change once its verdict is in is asked everywhere.
import { keepTools, settleBetter } from "./keep.ts";
import type { Loop, Part } from "./loop.ts";
import { SelfBuild } from "./self-build.ts";

export const selfBuildPart = (loop: Loop): Part => {
  const self = SelfBuild.of(loop);
  // The next look back can be days away, and the count it waits for is there within minutes.
  let waits = false;
  const settle = (): void => void (waits = settleBetter(loop));
  self?.arrived().catch((error) => console.error("what Hamlet built before this start:", error));
  return {
    tools: { ...self?.tools(), ...keepTools(loop) },
    page: (asked) => self?.page(asked) ?? { here: false },
    looked: settle,
    minute: async () => { try { if (waits) settle(); } finally { await self?.minute(); } },
    stop: async () => self?.stop(),
  };
};
