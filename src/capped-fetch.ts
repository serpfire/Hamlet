// Loaded before the page reader's own script (context-mode.ts). A small answer can unpack to gigabytes, which would be cut into pieces and kept
// on disk, so what a page holds once unpacked has a limit too. Over https nobody but the reader itself can measure that.
export const MOST = 8_000_000;

export const capped = (real: typeof fetch, most = MOST): typeof fetch => async (...asked) => {
  const got = await real(...asked);
  if (got.body === null) return got;
  let had = 0;
  const body = got.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(part, out) {
      if ((had += part.byteLength) > most) throw new Error(`this page is larger than ${most / 1_000_000} MB, and is not read`);
      out.enqueue(part);
    },
  }));
  return new Response(body, { status: got.status, statusText: got.statusText, headers: got.headers });
};

globalThis.fetch = capped(globalThis.fetch);
