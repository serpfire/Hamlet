// Taking one live change back out. It says first what else comes out with it and what stays, and when later work stands in
// the way it offers to have the undo built instead.
import { computed, inject, ref, shallowRef } from "/vue.js";
import { ask } from "/parts.js";

const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const Undo = {
  props: ["task"],
  setup(props) {
    const hub = inject("hub"), box = ref(null), busy = ref(false), look = shallowRef(null), wrong = ref(""), why = ref(""), after = ref("fix");
    const open = async () => {
      [look.value, wrong.value, why.value, after.value] = [null, "", "", "fix"];
      box.value.showModal();
      try {
        look.value = await ask(`/api/undo?task=${encodeURIComponent(props.task)}`);
      } catch (error) {
        wrong.value = error.message;
      }
    };
    const go = async () => {
      busy.value = true;
      const done = await hub.act("undo_change", { task: props.task, why: why.value, after: after.value }, look.value.fits ? "Undo" : "Asked Hamlet to build the undo");
      busy.value = false;
      if (done) box.value?.close();
    };
    return { hub, box, busy, look, wrong, why, after, open, go, some, outside: (e) => e.target === box.value && box.value.close(), ready: computed(() => why.value.trim() !== "") };
  },
  template: `<button class="undo" @click="open">Undo this change</button>
    <dialog ref="box" class="sure" aria-labelledby="undo-title" @click="outside"><div class="inside"><h2 id="undo-title">Undo this change?</h2><p class="goal">{{ hub.title(task) }}</p>
      <template v-if="wrong"><p class="said">{{ wrong }}</p><div class="row"><button autofocus @click="box.close()">Close</button></div></template><p v-else-if="!look" class="empty">Looking at what it would take out…</p>
      <template v-else><div v-if="look.also.length"><h3>{{ some(look.also.length, "change built on it comes out too", "changes built on it come out too") }}</h3><ul><li v-for="t in look.also" :key="t">{{ hub.title(t) }}</li></ul></div>
        <p v-if="look.fits">{{ look.also.length ? "They are" : "It is" }} taken out of the app and the app is deployed again. Everything else stays live. The full tests run after that, not before, and a batch being tested now starts over.<template v-if="hub.state.value.frozen !== null"> Deploys are frozen, so it stays in the live app until they no longer are.</template></p>
        <div v-else><h3>It can't simply be taken out</h3><p v-if="look.database">It also changed the database, and undoing code does not undo that.</p><p v-if="look.later.length || !look.database">Later work changed the same files<template v-if="look.later.length">, such as:</template><template v-else>.</template></p><ul v-if="look.later.length"><li v-for="t in look.later.slice(0, 3)" :key="t">{{ hub.title(t) }}</li></ul><p>An agent can build the undo around that. It is tested like any change and goes first in line.</p></div>
        <fieldset v-if="look.fits"><legend>And then</legend><label class="pick"><input type="radio" value="fix" v-model="after" />Its builder fixes it, and it goes live again</label><label class="pick"><input type="radio" value="leave" v-model="after" />Leave it out</label></fieldset>
        <label>What is wrong with it?<textarea v-model="why" autofocus></textarea></label>
        <div class="row"><button @click="box.close()">Keep it live</button><button :class="look.fits ? 'danger' : 'main'" :disabled="busy || !ready" @click="go">{{ look.fits ? "Undo it now" : "Have the undo built" }}</button></div></template></div></dialog>`,
};
