/**
 * The catalogue of the shared controls, built into one HTML file by
 * `make component-catalogue`. The page that frames it picks the element:
 * it posts `{catalogue: {element, dark}}` and gets `{element, height}` back.
 * The frame has no origin, so nothing here may need storage or the network.
 */
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "@/i18n/config";
import "@/index.css";
import texts from "./pl.json";
import { ELEMENTS } from "./specimens";

const elements = texts.groups.flatMap((group) => group.elements);

/** `asked` counts the messages, so that each one is answered with a height. */
function Stage({ id, asked }: { id: string; asked: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    let reported = 0;
    const report = () => {
      // The observer also fires for the element that has just been replaced.
      if (!node.isConnected) return;
      const height = Math.ceil(node.getBoundingClientRect().height);
      if (height === reported) return;
      reported = height;
      window.parent.postMessage({ element: id, height }, "*");
    };
    const observer = new ResizeObserver(report);
    observer.observe(node);
    report();
    return () => observer.disconnect();
  }, [id, asked]);

  const Element = ELEMENTS[id];
  // A window covers the frame and adds nothing to its height.
  const covers = elements.some((e) => e.id === id && "window" in e);
  return (
    <div
      ref={box}
      className={`bg-surface-card p-5 text-on md:p-8 ${covers ? "min-h-[640px]" : ""}`}
    >
      {Element && <Element />}
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
let messages = 0;

function show(id: string, dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  root.render(
    <MemoryRouter>
      <Stage key={id} id={id} asked={messages++} />
    </MemoryRouter>,
  );
}

// Registered as the script runs: the framing page may post on `load`.
window.addEventListener("message", (event) => {
  const asked = event.data?.catalogue;
  if (asked) show(asked.element, Boolean(asked.dark));
});
show(elements[0].id, false);
