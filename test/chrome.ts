// Chrome for a test. What the test has open is cleared away also when Chrome does not start: a server left open keeps the file's
// process alive for ever, and the whole run waits on it.
import type { TestContext } from "node:test";
import { chromium, type Browser } from "playwright-core";

/** Starts Chrome, which has a minute for it. When the test ends, Chrome is closed first and then `clear` is called. */
export function chrome(t: TestContext, clear: () => unknown = () => {}, how: Parameters<typeof chromium.launch>[0] = { channel: "chrome" }): Promise<Browser> {
  const browser = chromium.launch({ timeout: 60_000, ...how });
  t.after(async () => {
    // One that did not start has failed the test already, and leaves nothing to close.
    try { await browser.then((b) => b.close(), () => {}); } finally { await clear(); }
  });
  return browser;
}
