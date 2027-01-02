// The drawing board: Excalidraw, bundled once and served from here, so the harness's own pages and the comment layer on
// a preview open the same one. `npm install` runs this file, which makes the bundle, and that of Tiptap for the message box (ui/editor.js).
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const HERE = join(import.meta.dirname, "..");
const LIB = join(HERE, "node_modules/@excalidraw/excalidraw/dist/prod");
const OUT = join(HERE, "node_modules/.draw");
const PAGE = join(HERE, "ui/draw.html");
const TYPES: Readonly<Record<string, string>> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" };

/** Its own page may be framed by the page that opens it, and reaches nothing but the harness. */
export const DRAW_POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' data:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/** One file of the board, by its path after the address it is served at, or null. */
export function drawFile(path: string): Readonly<{ type: string; data: Buffer }> | null {
  const root = path === "" ? PAGE : path.startsWith("fonts/") ? LIB : OUT;
  const at = path === "" ? PAGE : normalize(join(root, path));
  const type = TYPES[extname(at)];
  if (!at.startsWith(root) || !type || !existsSync(at)) return null;
  return { type, data: readFileSync(at) };
}

export async function bundle(): Promise<void> {
  const { build } = await import("esbuild");
  mkdirSync(OUT, { recursive: true });
  await build({
    entryPoints: { draw: join(HERE, "ui/draw.jsx") }, outdir: OUT, bundle: true, splitting: true, format: "esm", minify: true, target: "es2022", jsx: "automatic", conditions: ["production"], logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"', "process.env.IS_PREACT": '"false"' },
    // The board's fonts are served beside it, not packed into its style sheet.
    external: ["*.woff2"],
  });
  // Only what the message box uses, so the page loads no more than that.
  await build({
    stdin: { contents: `export { Editor } from "@tiptap/core"; export { Fragment, Slice } from "@tiptap/pm/model"; export { Placeholder } from "@tiptap/extensions"; export { StarterKit } from "@tiptap/starter-kit"; export { Bold } from "@tiptap/extension-bold"; export { Italic } from "@tiptap/extension-italic"; export { HardBreak } from "@tiptap/extension-hard-break";`, resolveDir: HERE },
    outfile: join(OUT, "tiptap.js"), bundle: true, format: "esm", minify: true, target: "es2022", logLevel: "warning",
  });
}

if (import.meta.main) await bundle();
