// A code diff: one table per file. A line's number opens a comment that goes to the agent.
import { computed, ref } from "/vue.js";
import { sends } from "/keys.js";

const LINES = 1500;

export function rowsOf(patch) {
  const rows = [];
  let old = 0, now = 0, inside = false;
  for (const raw of patch.replace(/\n$/, "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) {
      [old, now, inside] = [Number(hunk[1]), Number(hunk[2]), true];
      rows.push({ kind: "h", text: hunk[3].trim() || `Line ${now}` });
    } else if (!inside) {
      if (/^(Binary files|new file|deleted file)/.test(raw)) rows.push({ kind: "h", text: raw });
    } else if (raw[0] === "+") rows.push({ kind: "a", now: now++, text: raw.slice(1) });
    else if (raw[0] === "-") rows.push({ kind: "r", old: old++, text: raw.slice(1) });
    else if (raw[0] === "\\") rows.push({ kind: "h", text: raw.slice(2) });
    else rows.push({ kind: "", old: old++, now: now++, text: raw.slice(1) });
  }
  return rows;
}

export const DiffView = {
  props: ["files", "canComment", "comment"],
  setup(props) {
    const at = ref(null), text = ref(""), busy = ref(false), all = ref(new Set());
    const parsed = computed(() => props.files.map((f) => ({ ...f, rows: rowsOf(f.patch) })));
    const open = (file, i) => ((at.value = `${file} ${i}`), (text.value = ""));
    const send = async (file, row) => {
      busy.value = true;
      const ok = await props.comment({ file, line: row.now ?? `${row.old} (removed)`, text: text.value });
      busy.value = false;
      if (ok) at.value = null;
    };
    return { at, text, busy, parsed, open, send, sends, LINES, all, showAll: (p) => (all.value = new Set([...all.value, p])),
      sum: computed(() => ({ n: props.files.length, a: props.files.reduce((n, f) => n + f.added, 0), r: props.files.reduce((n, f) => n + f.removed, 0) })) };
  },
  template: `<p v-if="!files.length" class="empty">Nothing has changed yet.</p><template v-else>
      <p>{{ sum.n === 1 ? "1 file" : sum.n + " files" }}, <span class="plus">{{ sum.a }} added</span>, <span class="minus">{{ sum.r }} removed</span><span v-if="canComment" class="mute">. Click a line number to comment on it.</span></p>
      <details v-for="(f, n) in parsed" :key="f.path + n" class="file" open><summary><span>{{ f.path }}</span><span class="plus">+{{ f.added }}</span><span class="minus">−{{ f.removed }}</span></summary>
        <table class="diff"><colgroup><col class="num old" /><col class="num" /><col /></colgroup><tbody><template v-for="(r, i) in all.has(f.path) ? f.rows : f.rows.slice(0, LINES)" :key="i">
          <tr v-if="r.kind === 'h'" class="h"><td colspan="3">{{ r.text }}</td></tr>
          <tr v-else :class="r.kind"><td class="n old">{{ r.old }}</td><td class="n"><button v-if="canComment" :aria-label="'Comment on ' + f.path + ' line ' + (r.now ?? r.old)" @click="open(f.path, i)">{{ r.now ?? "−" }}</button><template v-else>{{ r.now ?? "−" }}</template></td><td>{{ r.text }}</td></tr>
          <tr v-if="at === f.path + ' ' + i" class="note"><td colspan="3"><form @submit.prevent="send(f.path, r)" style="display:grid;gap:10px"><textarea v-model="text" aria-label="Comment for the agent" autofocus @keydown="sends($event) && ($event.preventDefault(), $event.target.form.requestSubmit($event.target.form.querySelector('.main')))"></textarea><div class="row"><button class="main" :disabled="busy || !text.trim()">Send to the agent</button><button type="button" @click="at = null">Cancel</button></div></form></td></tr>
        </template></tbody></table>
        <p v-if="f.rows.length > LINES && !all.has(f.path)" style="padding:14px"><button @click="showAll(f.path)">Show all {{ f.rows.length }} lines</button></p></details></template>`,
};
