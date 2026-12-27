// The drawing board, in a frame. It is opened one of three ways: blank, over a picture (?on=address), or see-through
// over the page that frames it (?over=page). When the owner is done it hands that page one picture, where it sits, the words
// written on it and the spots it points at, so an agent gets the meaning even if it reads the picture badly.
import "./draw-home.js";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, exportToBlob, getCommonBounds } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";

const ask = new URLSearchParams(location.search);
const over = ask.has("over"), on = ask.get("on"), done = ask.get("send") ?? "Attach";
const PAD = 12;

const tell = (message, move = []) => parent.postMessage({ from: "draw", ...message }, location.origin, move);
const alive = (api) => api.getSceneElements().filter((e) => !e.isDeleted);

/** Where a drawn thing points: an arrow's tip, or the middle of anything else that marks a spot. */
const tip = (e) => {
  const end = e.type === "arrow" ? e.points.at(-1) : e.type === "text" || e.type === "image" ? null : [e.width / 2, e.height / 2];
  return end && { kind: e.type, x: e.x + end[0], y: e.y + end[1] };
};

async function picture(api) {
  const elements = alive(api), { scrollX, scrollY, zoom } = api.getAppState();
  const scale = over ? Math.max(1, devicePixelRatio) : 2;
  const blob = await exportToBlob({ elements, files: api.getFiles(), mimeType: "image/png", exportPadding: PAD,
    appState: { exportBackground: !over, viewBackgroundColor: "#ffffff", exportWithDarkMode: false },
    getDimensions: (width, height) => ({ width: width * scale, height: height * scale, scale }) });
  const [left, top, right, bottom] = getCommonBounds(elements);
  const at = (x, y) => ({ x: (x + scrollX) * zoom.value, y: (y + scrollY) * zoom.value });
  return { png: await blob.arrayBuffer(), ...at(left - PAD, top - PAD), w: (right - left + 2 * PAD) * zoom.value, h: (bottom - top + 2 * PAD) * zoom.value,
    words: elements.filter((e) => e.type === "text").map((e) => e.text.trim()).filter(Boolean),
    points: elements.map(tip).filter(Boolean).slice(0, 12).map((p) => ({ kind: p.kind, ...at(p.x, p.y) })) };
}

async function under(api) {
  const data = await (await fetch(on)).blob();
  const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(data); });
  const image = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error("that picture could not be opened")); i.src = url; });
  // An SVG with no size of its own has none to give.
  const width = image.naturalWidth || 1000, height = image.naturalHeight || 700;
  api.addFiles([{ id: "under", dataURL: url, mimeType: data.type, created: Date.now() }]);
  api.updateScene({ elements: convertToExcalidrawElements([{ type: "image", fileId: "under", status: "saved", x: 0, y: 0, width, height, locked: true }]), captureUpdate: CaptureUpdateAction.NEVER });
  api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9 });
}

function Board() {
  const [api, setApi] = useState(null), [busy, setBusy] = useState(false), [drawn, setDrawn] = useState(false), [wrong, setWrong] = useState("");
  useEffect(() => {
    if (!api) return;
    api.setActiveTool({ type: "arrow" });
    if (on) under(api).catch((error) => setWrong(error.message));
    // Words typed before their font has come are measured in another one, and lose their last letter.
    document.fonts.load("28px Nunito").then(() => tell({ is: "ready" }), (error) => setWrong(`The font did not load: ${error.message}`));
  }, [api]);
  const finish = async () => {
    setBusy(true);
    try {
      const made = await picture(api);
      tell({ is: "done", ...made }, [made.png]);
    } catch (error) {
      setWrong(`The picture could not be made: ${error.message}`);
      setBusy(false);
    }
  };
  useEffect(() => {
    const heard = (e) => { if (e.origin === location.origin && e.data?.to === "draw") (setWrong(e.data.wrong ?? ""), setBusy(false)); };
    addEventListener("message", heard);
    return () => removeEventListener("message", heard);
  }, []);
  const start = useMemo(() => ({ appState: { viewBackgroundColor: over ? "transparent" : "#ffffff", currentItemStrokeColor: "#e03131", currentItemStrokeWidth: 4, currentItemRoughness: 0, currentItemFontFamily: 6, currentItemFontSize: 28 } }), []);
  return (
    <Excalidraw excalidrawAPI={setApi} initialData={start} theme="light" autoFocus handleKeyboardGlobally
      onChange={(elements) => setDrawn(elements.some((e) => !e.isDeleted && !e.locked))}
      UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, toggleTheme: false, changeViewBackgroundColor: false } }}
      renderTopRightUI={() => (
        <div className="finish">
          {wrong && <span role="alert">{wrong}</span>}
          <button type="button" onClick={() => tell({ is: "closed" })}>Cancel</button>
          <button type="button" className="main" disabled={!drawn || busy} onClick={finish}>{busy ? "Sending…" : done}</button>
        </div>
      )} />
  );
}

createRoot(document.getElementById("board")).render(<Board />);
