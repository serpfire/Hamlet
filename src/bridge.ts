// The way into a fence that has a network of its own, as Linux gives one: a dev server in it cannot be reached from outside. Only
// calls from outside are carried, so what runs in there still reaches nothing. It is the inside that dials, to a socket it can read and
// not replace. Were it the outside, code in there could put a link in the socket's place and be spoken to as some other program.
import { spawn } from "node:child_process";
import { chmodSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

/** How many connections the inside keeps ready. One is replaced as soon as it is used, so this bounds a burst and not the whole. */
const READY = 16;
/** How long a call waits for one of them. */
const WAIT_MS = 5000;
const listening = (server: Server, on: string | Readonly<{ port: number; host: string }>): Promise<unknown> => new Promise((ok, no) => server.once("error", no).listen(on, () => ok(null)));

/** `answers` says whether something in there takes calls on the port now. */
export type Bridge = Readonly<{ folder: string; wrap: (command: readonly [string, ...string[]]) => readonly [string, ...string[]]; answers: () => Promise<boolean>; close: () => void }>;

/** Takes calls on this port of 127.0.0.1 and carries them to the same port in the fence. `folder` has to be open to read in there, and shut to writes. */
export async function bridge(folder: string, port: number): Promise<Bridge> {
  const at = join(folder, "s"), ready: Socket[] = [], waiting: ((s: Socket | null) => void)[] = [], open = new Set<Socket>();
  let begun = false, over = false;
  const hold = (s: Socket): void => void (open.add(s), s.on("error", () => s.destroy()).on("close", () => open.delete(s)));
  const next = (): Promise<Socket | null> => {
    const one = ready.shift();
    if (one || !begun || over) return Promise.resolve(one ?? null);
    return new Promise((resolve) => {
      const late = setTimeout(() => (waiting.splice(waiting.indexOf(take), 1), resolve(null)), WAIT_MS);
      const take = (s: Socket | null): void => (clearTimeout(late), resolve(s));
      waiting.push(take);
    });
  };
  /** A connection to the port in there, or null when nothing takes it. */
  const dial = async (): Promise<Socket | null> => {
    const s = await next();
    if (s === null) return null;
    return new Promise((resolve) => {
      const gone = (): void => resolve(null);
      s.once("close", gone);
      s.once("readable", () => {
        // One byte says that it is through. What comes after it is the server's. An end in its place says that nothing took the call.
        if (s.read(1) === null) return void s.destroy();
        s.off("close", gone);
        resolve(s);
      });
      s.write("+");
    });
  };
  const inside = createServer({ allowHalfOpen: true }, (s) => {
    // One that was on its way in as this closed.
    if (over) return void s.destroy();
    begun = true;
    hold(s);
    s.on("end", () => ready.includes(s) && s.destroy()).on("close", () => ready.includes(s) && ready.splice(ready.indexOf(s), 1));
    const first = waiting.shift();
    if (first) first(s);
    else ready.push(s);
  });
  const outside = createServer({ allowHalfOpen: true }, (s) => {
    hold(s);
    dial().then((to) => {
      if (to === null || s.destroyed) return void (s.destroy(), to?.destroy());
      s.on("close", () => to.destroy()), to.on("close", () => s.destroy());
      s.pipe(to).pipe(s);
    }, () => s.destroy());
  });
  await listening(inside, at);
  chmodSync(at, 0o600);
  try {
    await listening(outside, { port, host: "127.0.0.1" });
  } catch (error) {
    inside.close();
    throw error;
  }
  return {
    folder,
    wrap: (command) => [process.execPath, import.meta.filename, at, String(port), ...command],
    answers: async () => {
      const s = await dial();
      s?.destroy();
      return s !== null;
    },
    close: () => {
      over = true;
      [inside, outside].forEach((s) => s.close());
      waiting.splice(0).forEach((w) => w(null));
      open.forEach((s) => s.destroy());
    },
  };
}

/** In the fence, around the program: keeps connections ready, and takes each to the port when it is called. */
function serve(socket: string, port: number, [program, ...args]: readonly string[]): void {
  const stand = (): void => {
    let used = false;
    const s = connect({ path: socket, allowHalfOpen: true });
    s.on("error", () => s.destroy()).on("end", () => used || s.destroy());
    // Hamlet has gone when none can be made. The program is then ended from outside.
    s.on("close", () => used || setTimeout(stand, 200).unref());
    s.once("readable", () => {
      if (s.read(1) === null) return;
      used = true;
      stand();
      const to = connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () => (s.write("+"), s.pipe(to).pipe(s)));
      to.on("error", () => s.destroy()).on("close", () => s.destroy());
      s.on("close", () => to.destroy());
    });
  };
  for (let i = 0; i < READY; i += 1) stand();
  const child = spawn(program, args, { stdio: "inherit" });
  child.on("error", (error) => (console.error(error.message), process.exit(127)));
  child.on("exit", (code) => process.exit(code ?? 1));
}

if (import.meta.main) serve(process.argv[2], Number(process.argv[3]), process.argv.slice(4));
