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
  "text-sm leading-relaxed [overflow-wrap:anywhere] [&_h3]:mb-1 [&_h3]:mt-3 [&_h3]:font-semibold [&_h3:first-child]:mt-0 [&_li>p]:!my-0 [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5";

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

/**
 * Asked for a heading or a list where the other already stands, a browser wraps a
 * list of its own in the heading, and the numbering starts again around it. The
 * heading goes inside each point instead, and the split list is joined up.
 */
export function keepHeadingsInsidePoints(box: HTMLElement): void {
  const wrapping = box.querySelectorAll("h3:has(> ol, > ul)");
  if (!wrapping.length) return;
  const selection = window.getSelection();
  // Moving a node drops the caret out of it. Hold it by the innermost node,
  // which moves whole and keeps its offsets.
  let caret = selection?.anchorNode;
  let offset = selection?.anchorOffset ?? 0;
  while (caret instanceof Element && caret.lastChild) {
    const past: boolean = offset >= caret.childNodes.length;
    caret = past ? caret.lastChild : caret.childNodes[offset];
    offset = !past
      ? 0
      : caret instanceof Text
        ? caret.length
        : caret.childNodes.length;
  }

  wrapping.forEach((heading) => {
    const list = heading.firstElementChild as Element;
    for (const point of list.children) {
      const inside = document.createElement("h3");
      inside.append(...point.childNodes);
      point.append(inside);
    }
    const before = heading.previousElementSibling;
    const after = heading.nextElementSibling;
    heading.replaceWith(...heading.childNodes);
    if (before?.tagName === list.tagName) {
      list.prepend(...before.childNodes);
      before.remove();
    }
    if (after?.tagName === list.tagName) {
      list.append(...after.childNodes);
      after.remove();
    }
  });

  if (!caret || !box.contains(caret)) return;
  // A line break cannot hold a caret; its parent can.
  if (caret.nodeName === "BR") selection?.collapse(caret.parentNode, 0);
  else selection?.collapse(caret, offset);
}
