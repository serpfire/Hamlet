// Files the owner attaches. A message holds a mark for each; the page draws the mark, and an agent is given the file's path,
// so any model that can open a file can use it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { Refused } from "./engine.ts";
import type { Store } from "./store.ts";

const TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8", ".json": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8",
};
export const MOST_BYTES = 25_000_000;
const MARK = /\[\[file:(\d+) ([^\]\n]+)\]\]/g;

/** Whether the bytes are what the name says, so a renamed file is refused here and not met by an agent. */
function fits(ext: string, data: Buffer): boolean {
  const starts = (...bytes: number[]): boolean => bytes.every((b, i) => data[i] === b);
  switch (ext) {
    case ".png": return starts(0x89, 0x50, 0x4e, 0x47);
    case ".jpg": case ".jpeg": return starts(0xff, 0xd8, 0xff);
    case ".gif": return starts(0x47, 0x49, 0x46, 0x38);
    case ".webp": return starts(0x52, 0x49, 0x46, 0x46) && data.subarray(8, 12).toString() === "WEBP";
    case ".pdf": return data.subarray(0, 1024).includes("%PDF-");
    case ".svg": return !data.includes(0) && /<svg[\s>]/i.test(data.toString());
    default: return !data.includes(0);
  }
}

export class Files {
  private readonly store: Store;
  private readonly folder: string;

  constructor(store: Store, work: string) {
    this.store = store;
    this.folder = join(work, "files");
    mkdirSync(this.folder, { recursive: true });
  }

  /** Keeps a file and returns the mark that stands for it in a message. */
  keep(given: string, data: Buffer): string {
    const name = given.split(/[\\/]/).at(-1)!.replace(/[[\]\n\r]/g, " ").trim().slice(-120);
    const ext = extname(name).toLowerCase();
    if (!Object.hasOwn(TYPES, ext)) throw new Refused([`${name || "that file"} is not a kind that can be attached: use ${Object.keys(TYPES).map((e) => e.slice(1)).join(", ")}`]);
    if (data.length === 0 || !fits(ext, data)) throw new Refused([`${name} is empty or is not really a ${ext.slice(1)} file`]);
    return this.store.tx(() => {
      const { id } = this.store.one("insert into files (name, ext, at) values (?, ?, ?) returning id", name, ext, this.store.now())!;
      writeFileSync(this.path(id, ext), data);
      this.store.event("file.kept", String(id), { name, bytes: data.length });
      return `[[file:${id} ${name}]]`;
    });
  }

  private path(id: number, ext: string): string {
    return join(this.folder, `${id}${ext}`);
  }

  read(id: number): Readonly<{ name: string; type: string; data: Buffer }> | null {
    const row = this.store.one("select * from files where id = ?", id);
    return row ? { name: row.name, type: TYPES[row.ext], data: readFileSync(this.path(id, row.ext)) } : null;
  }

  /** A message as an agent reads it: each mark becomes the file's name and where to open it. */
  forAgent(text: string): string {
    return text.replace(MARK, (mark, id) => {
      const row = this.store.one("select * from files where id = ?", Number(id));
      return row ? `[attached file "${row.name}": open ${this.path(row.id, row.ext)}]` : mark;
    });
  }
}
