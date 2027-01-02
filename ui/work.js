// The Work screen: all that is to do, being built, on its way in and live, in one place. Its three views show the same work,
// by stage, by swarm and by time, and a change opens beside each of them. What waits to be sorted, new work and room have a
// page of their own behind a button.
import { computed, inject, provide } from "/vue.js";
import { GroupBy, WorkBoard } from "/board.js";
import { NewWork, Sort, useLists } from "/lists.js";
import { useAgents } from "/now.js";
import { Room, useRoom } from "/room.js";
import { Swarms } from "/swarms.js";

export const VIEWS = [["board", "Board"], ["swarms", "Swarms"], ["time", "Time"]];
const PAGES = { sort: ["To sort", Sort], new: ["New work", NewWork], room: ["Room", Room] };
/** The view that was used last on this device. */
const KEY = "hamlet.work";
const last = () => { const was = localStorage.getItem(KEY); return VIEWS.some(([n]) => n === was) ? was : "board"; };

/** What an address of this screen opens. The five old screens have theirs still, since links to them are about, and an address of the old Work page named an area. */
const OLD = { board: "board", swarms: "swarms", queue: "time", agents: "room" };
export function workAt(name, rest) {
  if (OLD[name]) [name, rest] = ["work", [OLD[name], ...rest]];
  if (name !== "work") return null;
  const [view, ...part] = rest, known = VIEWS.some(([n]) => n === view) || Object.hasOwn(PAGES, view);
  const at = known ? { view, part: part.join("/") } : { view: view ? "board" : last(), part: rest.join("/") };
  if (VIEWS.some(([n]) => n === at.view)) localStorage.setItem(KEY, at.view);
  return { name: "work", view: at.view, part: decodeURIComponent(at.part).replace(/^part:/, "") };
}

export const Work = {
  components: { GroupBy, Swarms, WorkBoard },
  setup() {
    const hub = inject("hub"), lists = useLists(hub);
    useAgents(hub), provide("lists", lists);
    return { hub, VIEWS, sorts: lists.sorts, room: useRoom(hub).says, page: computed(() => PAGES[hub.route.view]) };
  },
  template: `<section v-if="page" class="w-page"><a href="#work" class="back">‹ Work</a><h1>{{ page[0] }}</h1><component :is="page[1]" /></section>
    <template v-else><div class="w-head"><h1>Work</h1><nav class="w-views" aria-label="Show the work by"><a v-for="[n, w] in VIEWS" :key="n" :href="'#work/' + n" :aria-current="hub.route.view === n ? 'page' : null">{{ w }}</a></nav>
        <GroupBy v-if="hub.route.view === 'board'" /><div class="row"><a class="w-room" href="#work/room">{{ room }}</a><a v-if="sorts" class="button" href="#work/sort">{{ sorts }} to sort</a><a v-else class="button" href="#work/sort">To sort</a><a class="button main" href="#work/new">New work</a></div></div>
      <Swarms v-if="hub.route.view === 'swarms'" /><WorkBoard v-else :look="hub.route.view" /></template>`,
};
