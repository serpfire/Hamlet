// Keeping the list of swarms in hand. Dismissing only takes a swarm off the list. Deleting ends its work for good: what is
// built and not live goes, and what is live, what was asked and what was answered stay as the record.
import { Refused, type Engine } from "./engine.ts";
import type { Queue } from "./queue.ts";
import type { Row, Store } from "./store.ts";

const some = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
function need(store: Store, id: string): Row {
  const row = store.one("select * from swarms where id = ?", id);
  if (!row || row.hidden === "deleted") throw new Refused([row ? `swarm ${id} was deleted` : `no swarm ${id}`]);
  return row;
}

/** One that is being worked on stays in sight. A dismissed one comes back by itself when work on it starts again. */
export function dismissSwarm({ store }: Engine, id: string): void {
  store.tx(() => {
    if (need(store, id).state === "running") throw new Refused([`${id} is still being worked on: pause it first, then dismiss it`]);
    store.run("update swarms set hidden = 'dismissed' where id = ?", id);
    store.event("swarm.dismissed", id);
  });
}

/** Dismisses every finished swarm with nothing left to land. */
export function dismissFinished({ store }: Engine): string {
  return store.tx(() => {
    const ready = store.all(`select id from swarms s where state = 'done' and hidden is null
      and not exists (select 1 from tasks t join cars c on c.task = t.id where t.swarm = s.id and t.state != 'dropped' and c.state in ('queued','held','batched','ejected'))`).map((s) => s.id as string);
    ready.forEach((id) => (store.run("update swarms set hidden = 'dismissed' where id = ?", id), store.event("swarm.dismissed", id)));
    return `${some(ready.length, "swarm", "swarms")} dismissed`;
  });
}

export function restoreSwarm({ store }: Engine, id: string): void {
  store.tx(() => {
    if (need(store, id).hidden === null) throw new Refused([`${id} is on the list already`]);
    store.run("update swarms set hidden = null where id = ?", id);
    store.event("swarm.restored", id);
  });
}

/** Refused while one of its changes is in a batch: taking that out would spoil the tests of all that ride with it. */
export function deleteSwarm(engine: Engine, queue: Queue, id: string, by = "owner"): void {
  const { store } = engine;
  store.tx(() => {
    need(store, id);
    const riding = store.one("select count(*) n from cars c join tasks t on t.id = c.task where t.swarm = ? and c.state = 'batched'", id)!.n;
    if (riding > 0) throw new Refused([`${some(riding, "change of it is", "changes of it are")} going live now: delete it when that is over`]);
    const tasks = store.all("select t.id, t.state, t.source, c.state car from tasks t left join cars c on c.task = t.id where t.swarm = ? and t.state != 'dropped'", id);
    const gone = tasks.filter((t) => t.car !== "landed"), live = tasks.filter((t) => t.car === "landed");
    const ended = tasks.flatMap((t) => endWork(store, t.id));
    live.forEach((t) => store.run("update tasks set state = 'done' where id = ?", t.id));
    gone.forEach((t) => {
      store.run("update tasks set state = 'dropped' where id = ?", t.id);
      store.run("update cars set state = 'removed', batch = null, note = 'its swarm was deleted' where task = ?", t.id);
      store.event("task.dropped", t.id, { why: "its swarm was deleted" });
    });
    store.run("update swarms set state = 'done', hidden = 'deleted' where id = ?", id);
    if (engine.focus === id) (store.set("focus", null), store.event("focus.set", "everything"));
    store.event("swarm.deleted", id, { by, dropped: gone.map((t) => t.id), live: live.map((t) => t.id), sources: [...new Set(gone.map((t) => t.source).filter(Boolean))] });
    queueMicrotask(() => ended.forEach((key) => engine.onStop(key)));
    engine.schedule();
  });
  queue.wake();
}

/** Ends all that goes on for a task and withdraws what it still asks. Gives the effects that were being carried out. */
function endWork(store: Store, task: string): string[] {
  const live = store.all("select key, state from effects where kind in ('turn','check','review','reply','judge') and state != 'done' and (ref = ? or substr(ref, 1, ?) = ?)", task, task.length + 1, `${task}#`);
  live.forEach((e) => store.run("update effects set state = 'done', ended = ?, outcome = 'stopped' where key = ?", store.now(), e.key));
  store.run("update attempts set state = 'failed', note = 'its swarm was deleted' where task = ? and state in ('running','waiting','checking')", task);
  store.run("delete from wakes where task = ?", task);
  store.all("select id from decisions where task = ? and answer is null", task).forEach((d) => {
    store.run("update decisions set answer = '', by = 'dropped' where id = ?", d.id);
    store.event("decision.withdrawn", d.id, { why: "its swarm was deleted" });
  });
  return live.filter((e) => e.state === "started").map((e) => e.key as string);
}
