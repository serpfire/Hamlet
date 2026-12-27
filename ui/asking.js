// Asking Hamlet beside what is being read on the Progress screen. It is the one chat Hamlet has: what is asked and answered here
// stands in the chat on Today too, and this shows only the lines about one thing.
import { computed, inject, nextTick, onMounted, onUnmounted, provide, reactive, ref, shallowRef, watch } from "/vue.js";
import { Composer, Lines, Working } from "/write.js";

/** Opens the panel about one thing: an id the server knows (`about` in src/progress.ts) and what it is called on the page. */
export const Ask = {
  props: { on: String, title: String, label: { type: String, default: "Ask about this" } },
  setup(props) {
    const asking = inject("asking");
    return { asking, open: (e) => asking.open({ on: props.on, title: props.title }, e.currentTarget) };
  },
  template: `<button type="button" class="ask-hamlet" :aria-expanded="asking.about.value?.on === on" :aria-label="label + ': ' + title" @click="open">{{ label }}</button>`,
};

/** What is being asked about, for every button and the panel. What was written about a thing stays until it is sent. */
export function useAsking() {
  const about = shallowRef(null), drafts = reactive({});
  let from = null;
  const asking = {
    about, drafts,
    open: (what, button) => ((from = button), (about.value = what)),
    shut: () => ((about.value = null), nextTick(() => from?.isConnected && from.focus())),
  };
  provide("asking", asking);
  return asking;
}

/** The words alone: the panel says at its top what they are about. */
const bare = (line) => (line.from === "owner" ? { ...line, text: line.text.replace(/^> [^\n]*\n\n/, "") } : line);

export const AskPanel = {
  components: { Composer, Lines, Working },
  props: ["about"],
  setup(props) {
    const hub = inject("hub"), asking = inject("asking"), got = shallowRef(null), log = ref(null);
    const lines = computed(() => (got.value ?? []).map(bare));
    const text = computed({ get: () => asking.drafts[props.about.on] ?? "", set: (words) => (asking.drafts[props.about.on] = words) });
    const read = async () => {
      const page = await hub.read(`/api/chat?on=${encodeURIComponent(props.about.on)}`), last = got.value?.at(-1)?.seq;
      if (!page) return;
      got.value = page.lines;
      if (page.lines.at(-1)?.seq === last) return;
      await nextTick();
      if (log.value) log.value.scrollTop = log.value.scrollHeight;
    };
    watch(hub.state, read, { immediate: true });
    const send = async (words, clear) => { if (await hub.write("chat", words, props.about.on)) clear(); };
    const key = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open]")) asking.shut(); };
    onMounted(() => addEventListener("keydown", key));
    onUnmounted(() => removeEventListener("keydown", key));
    return { asking, got, lines, log, text, send };
  },
  template: `<aside class="asking" aria-label="Ask Hamlet" :data-on="about.on"><div class="head"><h2>Ask Hamlet</h2><button type="button" @click="asking.shut()">Close</button></div><p class="about"><span>About</span> {{ about.title }}</p>
      <div ref="log" class="log" tabindex="0" role="region" aria-label="Questions and answers"><p v-if="!got" class="empty">Reading…</p><p v-else-if="!lines.length" class="empty">Ask why, what it would change, or what to try. Hamlet is told what this page shows. Its answer comes here, and stands in the chat on Today too.</p><Lines v-else :lines="lines" /><Working v-if="lines.at(-1)?.from === 'owner'" /></div>
      <Composer v-model="text" label="Your question to Hamlet" hint="Ask a question, or say what to try" enter focus @send="send" /></aside>`,
};
