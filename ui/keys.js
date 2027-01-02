// The key that sends what was written, one for every box whose words go to Hamlet or to an agent. Return alone starts a new line in all of them.

/** Whether this key press sends: Command or Ctrl with Return. Not one that ends a word being composed, nor a key held down, which would send twice. */
export const sends = (e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing && !e.repeat;

/** What that key is called on this device, or null where there is most likely no keyboard. */
export const sendKey = () => (matchMedia("(pointer: coarse)").matches ? null : /Mac/.test(navigator.platform) ? "Command+Return" : "Ctrl+Enter");
