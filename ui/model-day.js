// The routine for a new model: its steps, what each came to, and the advice. It switches nothing: a session changes the settings once the owner
// says yes. Below it stand the lessons that were proven on the model before.
import { inject, shallowRef, watch } from "/vue.js";
import { Act } from "/parts.js";

export const ModelDay = {
  components: { Act },
  setup() {
    const hub = inject("hub"), p = shallowRef({});
    watch(hub.state, async () => { const got = await hub.read("/api/loop/model-day"); if (got) p.value = got; }, { immediate: true });
    return { p };
  },
  template: `<section v-if="p.day"><h2>A new model</h2><p class="lead">{{ p.day.new }} against {{ p.day.old }}: {{ p.day.said }}</p>
      <p v-for="w in p.day.advice.why" :key="w">{{ w }}</p>
      <p><strong>As reviewer: {{ p.day.reviewers.said }}</strong></p><p v-for="w in p.day.reviewers.why" :key="w">{{ w }}</p>
      <template v-if="p.day.change.length"><h3>What would change in harness.json</h3><ul><li v-for="c in p.day.change" :key="c">{{ c }}</li></ul><p class="mute">Nothing here switches it. Say yes in a chat, and a Claude session makes this change.</p></template><p v-else-if="p.day.advice.do === 'switch'" class="mute">harness.json says so already.</p>
      <ul class="items"><li v-for="s in p.day.steps" :key="s.step"><div><details v-if="s.lines.length"><summary><strong>{{ s.about }}</strong></summary><p v-for="l in s.lines" :key="l">{{ l }}</p></details><strong v-else>{{ s.about }}</strong></div><span class="mute">{{ s.state }}</span></li></ul>
      <p class="mute">“Keep” means not shown: {{ p.day.missed }}. A newer model often needs a newer Claude Code: update that before the first step. On which model each part of Hamlet was proven stands in the list of its parts.</p></section>
    <section v-if="p.lessons?.length || p.cannot?.length"><div class="head"><h2>Lessons proven on the model before</h2><Act v-if="p.lessons.length && p.testing && !p.tapped" label="Test them again" tool="test_lessons_again" :args="{}" /></div>
      <p v-if="p.lessons.length" class="mute">{{ p.tapped ? "They go back into a test, three at a time." : "A test tells every second task a lesson, three lessons at a time. One that no longer helps is retired." }}</p>
      <ul v-if="p.lessons.length" class="items"><li v-for="l in p.lessons" :key="l.id">{{ l.text }}</li></ul>
      <details v-if="p.cannot.length" class="fold"><summary>No test can show these<span class="mute">{{ p.cannot.length }}</span></summary><ul class="items"><li v-for="l in p.cannot" :key="l.id">{{ l.text }}</li></ul></details></section>`,
};
