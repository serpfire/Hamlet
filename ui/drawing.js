// The drawing board in a dialog of its own. `hub.draw({ on, send })` opens it, blank or over a picture, and gives back
// the finished drawing as a file, or null when it was closed.
import { onMounted, onUnmounted, ref } from "/vue.js";
import { Composer } from "/write.js";

export const Board = {
  props: ["ask"],
  setup(props) {
    const box = ref(null), frame = ref(null);
    const end = (file) => (props.ask.done(file), box.value?.close());
    const heard = (e) => {
      if (e.origin !== location.origin || e.source !== frame.value?.contentWindow || e.data?.from !== "draw") return;
      if (e.data.is === "ready") frame.value.focus();
      if (e.data.is === "closed") end(null);
      if (e.data.is === "done") end(new File([e.data.png], "drawing.png", { type: "image/png" }));
    };
    const query = new URLSearchParams({ send: props.ask.send ?? "Attach", ...(props.ask.on ? { on: props.ask.on } : {}) });
    onMounted(() => (addEventListener("message", heard), box.value.showModal()));
    onUnmounted(() => removeEventListener("message", heard));
    return { box, frame, end, src: `/draw/?${query}` };
  },
  // Escape belongs to the board, where it lets go of a shape. Cancel closes it.
  template: `<dialog ref="box" class="board" aria-label="Drawing board" @cancel.prevent><iframe ref="frame" :src="src" title="Drawing board"></iframe></dialog>`,
};

/** Draw on a picture, then say what you mean and send both. */
export const DrawOn = {
  components: { Composer },
  props: ["on", "to"],
  inject: ["hub"],
  data: () => ({ file: null, text: "" }),
  methods: {
    async start() { this.file = await this.hub.draw({ on: this.on, send: "Use this" }); },
    async send(words, clear) { if (await this.hub.write(this.to, words)) (clear(), (this.file = null)); },
  },
  template: `<Composer v-if="file" v-model="text" :files="[file]" label="What the drawing means" hint="Add words if you like" @send="send"><button type="button" @click="file = null">Cancel</button></Composer><button v-else @click="start">Draw on it</button>`,
};
