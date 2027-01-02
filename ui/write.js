// Writing and reading messages: one composer for every place the owner writes, one way to draw what was written, and the
// popup that a selection opens.
import { computed, inject, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "/vue.js";
import { Words } from "/editor.js";
import { sendKey } from "/keys.js";
import { Go, Rich } from "/links.js";
import { beside, GRIP, movable, stays } from "/place.js";

const KINDS = ".png,.jpg,.jpeg,.gif,.webp,.svg,.pdf,.txt,.md,.csv,.json,.log";
const MARK = /\[\[file:(\d+) ([^\]\n]+)\]\]/;
const PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;

/** What a copy gives: the words, with a file as its name. */
const plain = (text) => String(text ?? "").replace(new RegExp(MARK, "g"), "$2");

/** What someone wrote. `to` is where a reply to it goes: "chat", or a task. */
export const Said = {
  components: { Rich },
  props: ["text", "to"],
  setup: (props) => {
    const hub = inject("hub");
    return { copy: async () => (await navigator.clipboard.writeText(plain(props.text)), hub.say("Copied")) };
  },
  template: `<div class="written" :data-reply="to"><Rich :text="text" />
      <button class="link copy" @click="copy">Copy</button></div>`,
};

const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
/** Lines of the chat, oldest first, with a heading where the day changes. `here` marks one of them. */
/** A long line shows its first paragraph, and the rest is a tap away. */
const LONG = 400;
const opening = (text) => text.trim().split(/\n\s*\n/)[0];
/** A question to the owner at the end stays in sight when the rest is folded. */
const asks = (text) => { const last = text.trim().split(/\n\s*\n/).at(-1); return /\*\*[^*]*\?[^*]*\*\*/.test(last) ? last : null; };
/** Hamlet's newest answer is never folded, and neither is the line that was asked for. */
const newest = (lines) => lines.findLast((c) => c.reply)?.seq;
const folds = (c, whole, here) => c.seq !== whole && c.seq !== here && c.from !== "owner" && c.text.length > LONG && opening(c.text).length < c.text.trim().length;

export const Lines = {
  components: { Go, Said },
  props: ["lines", "here"],
  setup: () => ({ time, day, folds, opening, asks, newest }),
  template: `<ul class="chat"><template v-for="(c, i) in lines" :key="c.seq"><li v-if="i === 0 || day(c.at) !== day(lines[i - 1].at)" class="day">{{ day(c.at) }}</li>
      <li :data-line="c.seq" :class="{ me: c.from === 'owner', note: c.note, here: c.seq === here }"><p><strong>{{ c.note ? "Update" : c.reply ? "Hamlet" : c.from === "owner" ? "You" : "Claude session" }}</strong> <span class="mute">{{ time(c.at) }}<template v-if="c.from === 'owner' && c.read !== undefined"> · {{ c.read ? "👀 Read " + time(c.read) : "Not read yet" }}</template></span></p><template v-if="c.rows"><p class="sum">{{ c.head }}</p><dl class="rows"><div v-for="r in c.rows" :key="r.label" :class="r.kind"><dt>{{ r.label }}</dt><dd><p v-for="(x, n) in r.items" :key="n"><Go v-if="x.task" :to="{ kind: 'task', id: x.task }">{{ x.title }}</Go><template v-else>{{ x.title }}</template></p><p v-if="r.more" class="mute">and {{ r.more }} more</p></dd></div></dl></template><template v-else-if="folds(c, newest(lines), here)"><Said :text="opening(c.text)" to="chat" /><details class="rest"><summary>Read the rest</summary><Said :text="c.text.trim().slice(opening(c.text).length).trim()" to="chat" /></details><div v-if="asks(c.text)" class="asks"><Said :text="asks(c.text)" to="chat" /></div></template><Said v-else :text="c.text" to="chat" /><p v-if="c.emoji" class="emoji" :aria-label="'Reactions: ' + c.emoji.join(' ')"><span v-for="e in c.emoji" :key="e">{{ e }}</span></p></li></template></ul>`,
};

/** Where the answer to the owner's newest line stands: waiting for a plan, next in turn, or what is being done for it. */
export const Working = {
  components: { Go },
  setup: () => ({ s: inject("hub").state, time }),
  template: `<p v-if="s.thinking && s.resting[s.main]" class="warn" role="status">Your message waits: {{ s.resting[s.main].replace(/\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z/, (t) => time(new Date(t).getTime())) }}.</p><div v-else-if="s.answering?.turn" class="working" role="status"><p>Working on your message since {{ time(s.answering.since) }}…</p><p v-if="s.answering.earlier" class="mute">{{ s.answering.earlier }} earlier {{ s.answering.earlier === 1 ? "step" : "steps" }}</p>
        <ol class="steps"><li v-for="(x, i) in s.answering.steps" :key="x.seq" :class="{ now: i === s.answering.steps.length - 1 }"><details v-if="x.did.length"><summary>{{ x.words }}</summary><ul><li v-for="d in x.did" :key="d">{{ d }}</li></ul></details><p v-else>{{ x.words }}</p></li></ol>
        <p v-if="s.answering.steps.length" class="mute"><Go :to="{ kind: 'session', id: 'orchestrator' }">See everything it did</Go></p></div><p v-else-if="s.answering" class="working" role="status">Your message is next. Something else is being finished first…</p><p v-else-if="s.thinking" class="working" role="status">Working on it…</p>`,
};

/** The first box that is clicked into on a device after that says, above it, what sends now. It stays until it is read or a
   message is sent, and never comes back. */
const TOLD = "hamlet.send-key";

/** A box to write in that takes files by button, paste or drop. Command or Ctrl with Return sends, as its button does. */
export const Composer = {
  components: { Words },
  props: { modelValue: String, label: String, hint: String, send: { type: String, default: "Send" }, busy: Boolean, focus: Boolean,
    /** Files it starts with, and a second way to send what was written. */
    files: Array, also: String },
  emits: ["update:modelValue", "send", "also"],
  setup(props, { emit }) {
    const hub = inject("hub"), box = ref(null), pick = ref(null), loading = ref(0), over = ref(false);
    const kept = ref([]), news = ref(false), key = sendKey();
    const tell = () => { if (localStorage.getItem(TOLD) === null) (localStorage.setItem(TOLD, "1"), (news.value = true)); };
    const full = () => [props.modelValue?.trim(), ...kept.value.map((f) => f.mark)].filter(Boolean).join("\n");
    const empty = computed(() => !props.modelValue?.trim() && kept.value.length === 0);
    const add = async (list) => {
      for (const file of list) {
        loading.value += 1;
        const mark = await hub.attach(file);
        loading.value -= 1;
        if (mark) kept.value = [...kept.value, { mark, name: file.name, url: PICTURE.test(file.name) ? `/api/file?id=${MARK.exec(mark)[1]}` : null }];
      }
    };
    const drop = (e) => ((over.value = false), add([...e.dataTransfer.files]));
    // The caller clears its text when the send worked, and so are the files.
    const go = (way = "send") => { if (!empty.value && !props.busy && loading.value === 0) emit(way, full(), () => ((kept.value = []), (news.value = false), emit("update:modelValue", ""))); };
    const draw = async () => { const file = await hub.draw({ send: "Attach" }); if (file) add([file]); };
    const focus = () => box.value.focus();
    onMounted(() => (props.focus && focus(), props.files && add(props.files)));
    return { box, pick, loading, over, kept, empty, news, key, tell, focus, add, drop, go, draw, KINDS };
  },
  template: `<form class="composer" :class="{ over }" @submit.prevent="go()" @dragover.prevent="over = true" @dragleave.self="over = false" @drop.prevent="drop">
      <div v-if="news" class="news" role="alert"><p><template v-if="key"><strong>{{ key }}</strong> now sends your message, and so does the button.</template><template v-else>The button sends your message.</template> {{ key === "Ctrl+Enter" ? "Enter" : "Return" }} alone starts a new line.</p><button type="button" @click="news = false; box.focus()">Got it</button></div>
      <Words ref="box" :text="modelValue" :label="label" :hint="hint" @words="$emit('update:modelValue', $event)" @focus="tell" @files="add" @send="go()" />
      <ul v-if="kept.length" class="row"><li v-for="(f, i) in kept" :key="f.mark" class="chip"><img v-if="f.url" :src="f.url" :alt="f.name" /><span v-else>{{ f.name }}</span><button type="button" class="link" :aria-label="'Remove ' + f.name" @click="kept = kept.filter((_, n) => n !== i)">Remove</button></li></ul>
      <div class="row"><button class="main" :disabled="empty || busy || loading > 0">{{ send }}</button><button v-if="also" type="button" :disabled="empty || busy || loading > 0" @click="go('also')">{{ also }}</button><button type="button" @click="pick.click()">Attach</button><button type="button" @click="draw">Draw</button><slot /><span v-if="loading" class="mute" role="status">Adding the file…</span></div>
      <input ref="pick" type="file" multiple :accept="KINDS" hidden @change="add([...$event.target.files]); $event.target.value = ''" /></form>`,
};

/** The words selected on the page, or "" when they are in a box one writes in, or in a command that is there to be copied: a reply
    that opened would take the keys, and Cmd-C would copy nothing. */
const chosenWords = () => {
  const chosen = getSelection(), node = chosen.anchorNode, el = node?.nodeType === 1 ? node : node?.parentElement;
  return !el || el.closest("textarea, input, .pop, .composer, .board, .command") ? "" : chosen.toString().trim();
};

/** Words selected anywhere on the page are copied, and a reply that quotes them opens beside them, ready to type in. It goes
    to the task they are about where the page says so (`data-reply`), and to the chat otherwise. */
export const Selection = {
  components: { Composer },
  setup() {
    const hub = inject("hub"), at = ref(null), quote = ref(""), to = ref("chat"), part = ref(), text = ref(""), copied = ref(""), pop = ref(null), home = shallowRef(document.body);
    let last = "", line, ours = false;
    const put = (p) => (at.value = { left: `${p.x}px`, top: `${p.y}px` });
    const shut = () => { if (pop.value?.matches(":popover-open")) pop.value.hidePopover(); at.value = null; text.value = ""; home.value = document.body; };
    const seen = async (e) => {
      // Words of the popup's own may be selected too, also when the pointer is let go outside it.
      if (ours || pop.value?.contains(e.target)) return;
      // The browser settles the selection just after the pointer is let go.
      await new Promise((r) => setTimeout(r, 0));
      const words = chosenWords(), begun = at.value && (text.value.trim() !== "" || pop.value.querySelector(".chip"));
      // A press on a button leaves an older selection standing: that is no new one.
      if (words === "" || (words === last && e.target.closest?.("button"))) return void ((last = words), at.value && !begun && shut());
      last = words;
      const chosen = getSelection(), r = chosen.getRangeAt(0).getBoundingClientRect(), node = chosen.anchorNode;
      // The reply never waits for the copy, which a browser may refuse or ask about.
      navigator.clipboard.writeText(words).then(() => (copied.value = "Copied"), (error) => (console.error("copy failed", error), (copied.value = "Not copied: press Cmd-C before you type")));
      // A reply already begun keeps what it quotes; the new words are only copied.
      if (begun) return;
      quote.value = words;
      to.value = (node.nodeType === 1 ? node : node.parentElement).closest("[data-reply]")?.dataset.reply ?? "chat";
      // A reply to words in the panel on the Progress screen belongs in that panel.
      part.value = (node.nodeType === 1 ? node : node.parentElement).closest("[data-on]")?.dataset.on;
      line = Number((node.nodeType === 1 ? node : node.parentElement).closest("[data-line]")?.dataset.line) || undefined;
      // Under an open dialog the rest of the page takes no clicks, so the reply has to be inside it.
      home.value = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
      put({ x: 0, y: 0 });
      await nextTick();
      if (!pop.value.matches(":popover-open")) pop.value.showPopover();
      // Only now has it a size, which goes by the words it quotes.
      put(beside(pop.value, r));
      pop.value.querySelector(".words")?.focus({ preventScroll: true });
    };
    // Letting go over a link after selecting its words is not a click on it.
    const click = (e) => { if (chosenWords() !== "" && e.detail > 0 && e.target.closest?.("a") && getSelection().containsNode(e.target, true)) (e.preventDefault(), e.stopPropagation()); };
    // With words of its own a thumb begins that reply. Alone, a thumbs up answers yes to a question of Hamlet's, and is only noted on anything else, so it never calls finished work back.
    const rate = async (thumb) => {
      if (text.value.trim() !== "" || pop.value.querySelector(".chip")) {
        text.value = `${thumb === "up" ? "👍" : "👎"} ${text.value.trim()}`;
        await nextTick();
        return pop.value.querySelector("form").requestSubmit();
      }
      if (await hub.act("rate", { thumb, words: quote.value, line, task: to.value === "chat" ? undefined : to.value }, thumb === "up" ? "Thumbs up" : "Thumbs down")) (shut(), getSelection().removeAllRanges());
    };
    const send = async (words, clear) => {
      // A line ends here where it ends for who reads the quote (src/who.ts).
      const body = `${quote.value.split(/\r\n?|[\n\u2028\u2029]/).map((l) => `> ${l}`).join("\n")}\n\n${words}`;
      if (await hub.write(to.value, body, part.value)) (clear(), shut(), getSelection().removeAllRanges());
    };
    const key = (e) => { if (e.key === "Escape" && at.value) (e.stopPropagation(), e.preventDefault(), shut()); };
    const closed = (e) => { if (e.target === home.value) shut(); };
    const on = [["pointerdown", (e) => (ours = Boolean(pop.value?.contains(e.target)))], ["pointerup", seen], ["click", click], ["keydown", key], ["close", closed]];
    onMounted(() => (on.forEach(([name, run]) => addEventListener(name, run, true)), movable(pop.value, ".head", put), stays(pop.value, put)));
    onUnmounted(() => on.forEach(([name, run]) => removeEventListener(name, run, true)));
    return { at, quote, to, text, copied, pop, home, hub, send, rate, shut };
  },
  template: `<Teleport :to="home"><div ref="pop" popover="manual" class="pop" :style="at" role="dialog" aria-label="Reply to the selected text">
      <template v-if="at"><div class="head"><button type="button" class="move" aria-label="Move this popup. Use the arrow keys" title="Drag to move">${GRIP}</button><span class="mute" role="status">{{ copied }}</span><div class="row"><button type="button" class="thumb" aria-label="Thumbs up" title="Good, or yes to a question" @click="rate('up')">👍</button><button type="button" class="thumb" aria-label="Thumbs down" title="Not good: Hamlet is told at once" @click="rate('down')">👎</button></div></div><blockquote class="said">{{ quote }}</blockquote><Composer v-model="text" :label="to === 'chat' ? 'Your reply' : 'Your reply to ' + hub.title(to)" @send="send"><button type="button" @click="shut">Cancel</button></Composer></template></div></Teleport>`,
};
