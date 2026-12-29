/** The formatting an agreement's terms may carry: what the server keeps. */
const ALLOWED = new Set([
  "h3",
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "ul",
  "ol",
  "li",
  "div",
]);

/** How terms look, on screen as they print: lists keep their marks. */
export const TERMS_PROSE =
  "text-sm leading-relaxed [overflow-wrap:anywhere] [&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:font-semibold [&_h3:first-child]:mt-0 [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5";

/** Elements whose words are not words of the terms. */
const DROPPED = new Set(["script", "style"]);

function copy(node: Node, into: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    into.appendChild(document.createTextNode(node.textContent ?? ""));
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.tagName.toLowerCase();
  if (DROPPED.has(tag)) return;
  // An element that may not stand is left out, and its words stay.
  const target = ALLOWED.has(tag) ? document.createElement(tag) : into;
  if (target !== into) into.appendChild(target);
  node.childNodes.forEach((child) => copy(child, target));
}

/**
 * Stored terms as nodes to put on screen: rebuilt element by element with no
 * attribute carried over, so nothing but the formatting reaches the page.
 */
export function termsNodes(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const fragment = document.createDocumentFragment();
  parsed.body.childNodes.forEach((child) => copy(child, fragment));
  return fragment;
}
