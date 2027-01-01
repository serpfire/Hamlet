// What every agent does at this moment, read once and shared by the Work screen and the page of a change.
import { onUnmounted, ref, shallowRef, watch } from "/vue.js";

/** What /api/agents said last, and the time by which the page counts how long something takes. */
export const agents = shallowRef(null), now = ref(Date.now());
let busy = false, again = false, shows = 0, timer;
async function read(hub) {
  if (busy) return void (again = true);
  busy = true;
  const fresh = await hub.read("/api/agents");
  busy = false;
  if (fresh) [agents.value, now.value] = [fresh, Date.now()];
  if (again) (again = false), read(hub);
}
/** Keeps it read for as long as something shows it. */
export function useAgents(hub) {
  if ((shows += 1) === 1) timer = setInterval(() => (now.value = Date.now()), 10_000);
  onUnmounted(() => { if ((shows -= 1) === 0) clearInterval(timer); });
  watch(hub.state, () => read(hub), { immediate: true });
  return agents;
}
