// Whether the owner is there to look at screens. While the owner is awake, the look and feel of a screen is settled with the owner as it is
// being built. Once the owner has said good night, builders settle it themselves and no screen waits.
import type { Engine } from "./engine.ts";
import type { Store } from "./store.ts";

/** Words from the owner this long after the good night mean a new day. Sooner, they are more likely one last thing. */
const NIGHT_MS = 4 * 3_600_000;

export const asleep = (store: Store): boolean => store.setting("owner.asleep") !== null;

/** Notes that the owner has gone to bed or is up again. Screens that wait for a look go on by themselves when nobody is there to look. */
export function rest(engine: Engine, sleeps: boolean, by: string): void {
  const { store } = engine;
  if (asleep(store) === sleeps) return;
  store.tx(() => {
    store.set("owner.asleep", sleeps ? String(store.now()) : null);
    store.event(sleeps ? "owner.asleep" : "owner.awake", "owner", { by });
    if (sleeps) engine.lookedAll();
  });
}

/** Called when the owner writes. */
export function stirs(engine: Engine): void {
  const since = Number(engine.store.setting("owner.asleep") ?? NaN);
  if (engine.store.now() - since > NIGHT_MS) rest(engine, false, "The owner wrote again");
}
