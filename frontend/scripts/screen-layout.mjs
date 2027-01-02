/**
 * The rules of the screen layout check: what is read off a drawn screen, and
 * which findings an exception lets through.
 *
 * Six faults:
 *
 *   row     — controls of one visual row differ in top or height by over 2px;
 *   wrapped — a button or badge label takes a second line;
 *   clipped — a control or table cell is cut at its container's edge;
 *   text    — text runs out of its box, is cut without an ellipsis, or is
 *             squeezed into a column a few letters wide;
 *   header  — below 768px, the actions beside a page title take more than one
 *             row (UI_GUIDELINES §11.4);
 *   zoom    — below 768px, field text under 16px, on which an iPhone zooms and
 *             stays zoomed (UI_GUIDELINES §2.10).
 *
 * Every rule prefers silence to a doubtful report: a control without a box of
 * its own (text button, bare icon) is not compared in a row, side-by-side cards
 * are not a row, and a deliberate sideways scroller clips nothing.
 */

/** Set on an element once named, so it keeps one name in every language. */
export const NAME_ATTRIBUTE = "data-layout-name";

/**
 * Name every element the check may report. Call while the screen shows
 * translation keys (`cimode`), so names match across languages. Self-contained:
 * it runs in the page.
 */
export function nameElements(attribute) {
  const stable = (text) =>
    text
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id")
      .replace(/\d+/g, "#")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
  const textOf = (el) => {
    if (!el) return "";
    const copy = el.cloneNode(true);
    copy
      .querySelectorAll("input, select, textarea")
      .forEach((child) => child.remove());
    return copy.textContent?.trim() ?? "";
  };
  const byIds = (el) =>
    (el.getAttribute("aria-labelledby") ?? "")
      .split(" ")
      .map((id) => textOf(document.getElementById(id)))
      .join(" ")
      .trim();
  const selector =
    'input, select, textarea, button, a, td, th, [role], [data-slot="badge"], span';
  for (const el of document.querySelectorAll(selector)) {
    const tag = el.tagName.toLowerCase();
    if (tag === "td" || tag === "th") {
      // By its column, never by what the record in it happens to say.
      el.setAttribute(attribute, `${tag} column ${el.cellIndex + 1}`);
      continue;
    }
    // React's generated ids say nothing and change with the tree.
    const id = /^[a-z][\w-]*$/i.test(el.id) ? el.id : "";
    const own =
      el.getAttribute("data-testid") ||
      el.getAttribute("name") ||
      id ||
      textOf(el.labels?.[0]) ||
      el.getAttribute("aria-label") ||
      byIds(el) ||
      (tag === "input" || tag === "textarea" || tag === "select"
        ? el.getAttribute("placeholder")
        : textOf(el)) ||
      "unnamed";
    const role = el.getAttribute("role");
    el.setAttribute(attribute, `${role || tag} "${stable(own)}"`);
  }
  // What else holds text of its own is named by that text.
  for (const el of document.querySelectorAll(`body *:not([${attribute}])`)) {
    const text = [...el.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join(" ");
    if (text.trim())
      el.setAttribute(
        attribute,
        `${el.tagName.toLowerCase()} "${stable(text)}"`,
      );
  }
}

/**
 * The faults of the topmost open dialog, else of the page, as
 * `[{ kind, elements, detail }]`. Self-contained: it runs in the page.
 */
export function measureLayout(attribute) {
  const TOLERANCE = 2;
  const viewportWidth = document.documentElement.clientWidth;

  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return (
      box.width >= 4 &&
      box.height >= 4 &&
      !el.closest('[aria-hidden="true"], [inert], [data-sonner-toaster]') &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  const nameOf = (el) => el.getAttribute(attribute) ?? el.tagName.toLowerCase();
  const px = (value) => Math.round(value * 10) / 10;

  const painted = (color) =>
    color !== "transparent" && !/(,|\/)\s*0(\.0+)?\)$/.test(color);
  /** A border on every side, or a shadow: the element frames what it holds. */
  const framed = (el) => {
    const style = getComputedStyle(el);
    return (
      style.boxShadow !== "none" ||
      ["Top", "Right", "Bottom", "Left"].every(
        (side) =>
          parseFloat(style[`border${side}Width`]) > 0 &&
          painted(style[`border${side}Color`]),
      )
    );
  };
  /** A box the eye can see, so its edges can be compared. */
  const boxed = (el) =>
    framed(el) || painted(getComputedStyle(el).backgroundColor);

  const dialog = [
    ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
  ]
    .filter(shown)
    .pop();
  const root = dialog ?? document.body;
  const all = (selector) => [...root.querySelectorAll(selector)].filter(shown);

  const FIELDS = [
    `input${["hidden", "checkbox", "radio", "range", "color", "file"]
      .map((type) => `:not([type="${type}"])`)
      .join("")}`,
    "select",
    "textarea",
  ].join(", ");
  const CONTROLS = [
    FIELDS,
    "button",
    "a[href]",
    '[role="combobox"]',
    '[role="button"]',
    '[role="tablist"]',
  ].join(", ");
  const found = all(CONTROLS).filter(
    (el) =>
      !["switch", "checkbox"].includes(el.getAttribute("role")) &&
      // A link is a control here only when it is drawn as one.
      (el.tagName !== "A" ||
        (boxed(el) && el.getBoundingClientRect().height <= 64)),
  );
  // A tab list, or a combobox wrapping its own input, is one control.
  const controls = found.filter(
    (el) => !found.some((other) => other !== el && other.contains(el)),
  );

  const faults = [];
  const report = (kind, elements, detail) =>
    faults.push({ kind, elements: elements.map(nameOf), detail });

  // ── One row ──────────────────────────────────────────────────────────────
  const rect = new Map(controls.map((el) => [el, el.getBoundingClientRect()]));
  const overlap = (a, b) =>
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const comparable = controls.filter((el) => {
    const box = rect.get(el);
    const overlaid = ["absolute", "fixed"].includes(
      getComputedStyle(el).position,
    );
    const textarea = el.tagName === "TEXTAREA";
    return (
      boxed(el) &&
      !overlaid &&
      // Taller than a control: a tile or a card that happens to be pressable.
      (textarea || box.height <= 64) &&
      // A button laid over a field stands inside its box.
      !controls.some((other) => {
        const around = rect.get(other);
        return (
          other !== el &&
          box.left >= around.left - 1 &&
          box.right <= around.right + 1 &&
          box.top >= around.top - 1 &&
          box.bottom <= around.bottom + 1
        );
      })
    );
  });

  /**
   * The children of the closest common ancestor holding `a` and `b`, when they
   * stand side by side in one row: not a column, not across a card's frame.
   */
  const sharedRow = (a, b) => {
    let common = a.parentElement;
    while (common && !common.contains(b)) common = common.parentElement;
    if (!common) return false;
    const branches = [a, b].map((el) => {
      let branch = el;
      while (branch.parentElement !== common) branch = branch.parentElement;
      return branch;
    });
    const [left, right] = branches.map((el) => el.getBoundingClientRect());
    if (!(left.right <= right.left + 1 || right.right <= left.left + 1))
      return false;
    return [a, b].every((el, i) => {
      const branch = branches[i];
      if (branch.getBoundingClientRect().height > 200) return false;
      for (let up = el; up !== branch; up = up.parentElement) {
        if (framed(up.parentElement)) return false;
      }
      return !controls.some(
        (other) =>
          other !== el &&
          branch.contains(other) &&
          overlap(rect.get(other), rect.get(el)) <= 0,
      );
    });
  };

  // One odd control among many is one fault, not one for each of the others.
  const reported = new Set();
  for (const [i, a] of comparable.entries()) {
    for (const b of comparable.slice(i + 1)) {
      if (reported.has(a) || reported.has(b)) continue;
      const one = rect.get(a);
      const two = rect.get(b);
      const apart = one.right <= two.left + 1 || two.right <= one.left + 1;
      if (!apart || overlap(one, two) <= 4) continue;
      const tops = Math.abs(one.top - two.top);
      // A text area is as tall as what it takes; only its top is compared.
      const heights = [a, b].some((el) => el.tagName === "TEXTAREA")
        ? 0
        : Math.abs(one.height - two.height);
      if (tops <= TOLERANCE && heights <= TOLERANCE) continue;
      if (!sharedRow(a, b)) continue;
      reported.add(a).add(b);
      report(
        "row",
        one.left <= two.left ? [a, b] : [b, a],
        `tops differ by ${px(tops)} px, heights ${px(one.height)} and ${px(two.height)} px`,
      );
    }
  }

  // ── Header actions on a second row ───────────────────────────────────────
  if (viewportWidth < 768) {
    for (const header of all("[data-page-header-actions]")) {
      const actions = [
        ...header.querySelectorAll(`${CONTROLS}, input[type="checkbox"]`),
      ]
        .filter(shown)
        .sort(
          (a, b) =>
            a.getBoundingClientRect().top - b.getBoundingClientRect().top,
        );
      const rows = [];
      for (const el of actions) {
        const { top, bottom } = el.getBoundingClientRect();
        const row = rows.at(-1);
        if (row && top < row.bottom - TOLERANCE)
          row.bottom = Math.max(row.bottom, bottom);
        else rows.push({ first: el, bottom });
      }
      if (rows.length > 1)
        report(
          "header",
          [rows[1].first],
          `the page's actions take ${rows.length} rows`,
        );
    }
  }

  // ── A field an iPhone zooms on ───────────────────────────────────────────
  if (viewportWidth < 768) {
    for (const el of all(FIELDS)) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16)
        report("zoom", [el], `its text is ${px(size)} px, under 16 px`);
    }
  }

  // ── A label on a second line ─────────────────────────────────────────────
  /** How many lines the text nodes of `parent` take. */
  const lines = (nodes) => {
    const range = document.createRange();
    const rects = nodes.flatMap((node) => {
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter((r) => r.width > 1);
    });
    const tops = [];
    for (const r of rects.sort((a, b) => a.top - b.top)) {
      const last = tops.at(-1);
      if (last === undefined || r.top - last > r.height / 2) tops.push(r.top);
    }
    return tops.length;
  };
  const labels = all(
    'button, [role="button"], [role="tab"], a[href], [data-slot="badge"], span[class*="rounded-full"]',
  ).filter((el) => {
    if (["combobox", "switch"].includes(el.getAttribute("role"))) return false;
    // Taller than a button gets with two lines: a tile or a card.
    if (el.getBoundingClientRect().height > 72) return false;
    // A text-style button has no box of its own, yet its label is one line.
    // A link in running text may wrap, so only a drawn link is a label here.
    if (
      el.matches('button, [role="button"], [role="tab"], [data-slot="badge"]')
    )
      return true;
    return boxed(el);
  });
  for (const el of labels) {
    const holders = new Map();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement;
      if (!node.textContent.trim() || !shown(parent)) continue;
      holders.set(parent, [...(holders.get(parent) ?? []), node]);
    }
    // More than one element of text is a choice with its description, not a
    // label.
    if (holders.size !== 1) continue;
    const [[holder, nodes]] = holders;
    // The heading of a phone list's row is a record's name, not a label: it
    // wraps whole on purpose (UI_GUIDELINES §14.7).
    if (holder.matches(":is(h2, h3) .row-name")) continue;
    const count = lines(nodes);
    if (count > 1) report("wrapped", [el], `its label takes ${count} lines`);
  }

  // ── Cut at an edge ───────────────────────────────────────────────────────
  /**
   * Sideways scrolling on purpose. A column that only scrolls vertically still
   * cuts what sticks out of its side.
   */
  const scrollsSideways = (el, style) =>
    ["auto", "scroll"].includes(style.overflowX) &&
    /overflow-(x-)?(auto|scroll)/.test(el.getAttribute("class") ?? "");
  /** What a fixed element inside is placed in, and so cut by. */
  const holdsFixed = (style) =>
    [
      style.transform,
      style.translate,
      style.scale,
      style.rotate,
      style.perspective,
      style.filter,
      style.backdropFilter,
    ].some((value) => value && value !== "none") ||
    /transform|translate|scale|rotate|perspective|filter/.test(
      style.willChange,
    ) ||
    /paint|layout|strict|content/.test(style.contain);
  /** With `ellipsis`, a container that marks its cut with one cuts nothing. */
  const cutBy = (el, { ellipsis = false } = {}) => {
    const box = el.getBoundingClientRect();
    let sideways = true;
    let downwards = true;
    let fixed = getComputedStyle(el).position === "fixed";
    for (let up = el.parentElement; up; up = up.parentElement) {
      const style = getComputedStyle(up);
      // A fixed dialog leaves the card it is written in, which cuts nothing.
      if (fixed && !holdsFixed(style)) continue;
      fixed = style.position === "fixed";
      const edge = up.getBoundingClientRect();
      const page = up === document.body || up === document.documentElement;
      if (sideways && !page && style.overflowX !== "visible") {
        const past = Math.max(box.right - edge.right, edge.left - box.left);
        // Wholly outside is put away (a closed panel), not cut.
        const partly = box.left < edge.right && box.right > edge.left;
        if (scrollsSideways(up, style)) sideways = false;
        else if (ellipsis && style.textOverflow === "ellipsis") return null;
        else if (past > 1 && partly && edge.width >= 8)
          return `${px(past)} px past the side of its container`;
      }
      if (downwards && !page && style.overflowY !== "visible") {
        const past = Math.max(box.bottom - edge.bottom, edge.top - box.top);
        const partly = box.top < edge.bottom && box.bottom > edge.top;
        if (["auto", "scroll"].includes(style.overflowY)) downwards = false;
        else if (past > 1 && partly && edge.height >= 8)
          return `${px(past)} px past the top or bottom of its container`;
      }
    }
    const past = Math.max(box.right - viewportWidth, -box.left);
    if (sideways && past > 1 && box.left < viewportWidth && box.right > 0)
      return `${px(past)} px past the edge of the screen`;
    return null;
  };
  const cells = all("td, th");
  for (const el of [...controls, ...cells]) {
    // A tab list scrolls its own tabs.
    if (el.getAttribute("role") === "tablist") continue;
    let detail = cutBy(el);
    const style = getComputedStyle(el);
    if (
      !detail &&
      el.matches('button, [role="button"], a, td, th') &&
      el.clientWidth > 0 &&
      el.scrollWidth - el.clientWidth > 1 &&
      style.overflowX !== "auto" &&
      style.textOverflow !== "ellipsis" &&
      !el.querySelector('[class*="truncate"], [class*="line-clamp"]') &&
      // A dot or a count pinned to a corner sticks out on purpose.
      ![...el.querySelectorAll("*")].some(
        (child) => getComputedStyle(child).position === "absolute",
      )
    ) {
      detail = `its content is ${el.scrollWidth - el.clientWidth} px wider than it is`;
    }
    if (detail) report("clipped", [el], detail);
  }

  // ── Text out of its box ──────────────────────────────────────────────────
  const holdsText = (el) =>
    [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
  for (const el of all("*")) {
    // What a control or a cell holds is measured with it.
    if (!holdsText(el) || el.closest(`${CONTROLS}, td, th`)) continue;
    const style = getComputedStyle(el);
    if (style.textOverflow === "ellipsis" || scrollsSideways(el, style))
      continue;
    const past = el.clientWidth > 0 ? el.scrollWidth - el.clientWidth : 0;
    const detail =
      cutBy(el, { ellipsis: true }) ??
      (past > 1 ? `its text is ${past} px wider than its box` : null);
    if (detail) report("text", [el], detail);
  }
  // A neighbour that never shrinks can leave a name no width at all, and what
  // a cell cannot hold covers the cell beside it. `shown` drops the first.
  for (const el of root.querySelectorAll("*")) {
    if (!holdsText(el) || !el.checkVisibility({ visibilityProperty: true }))
      continue;
    const box = el.getBoundingClientRect();
    if (
      box.width === 0 &&
      box.height > 0 &&
      !el.closest('[aria-hidden="true"]')
    )
      report("text", [el], "its text has no room at all");
  }
  for (const el of all("td *, th *")) {
    if (!holdsText(el)) continue;
    const cell = el.closest("td, th");
    let up = el;
    while (up !== cell && getComputedStyle(up).overflowX === "visible")
      up = up.parentElement;
    if (up !== cell) continue;
    const box = el.getBoundingClientRect();
    const edge = cell.getBoundingClientRect();
    const past = Math.max(edge.left - box.left, box.right - edge.right);
    if (past > 1)
      report("text", [el], `${px(past)} px past the side of its cell`);
  }
  // Nothing sticks out of a name broken every few letters, and nobody can
  // read it: a column under five letters wide and over four lines tall.
  for (const el of all("*")) {
    if (!holdsText(el)) continue;
    // The words, not the box: a cell is as tall as the tallest in its row.
    const words = document.createRange();
    words.selectNodeContents(el);
    const { width } = el.getBoundingClientRect();
    const { height } = words.getBoundingClientRect();
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
    const lines = Math.round(height / line);
    if (lines > 4 && width < 5 * parseFloat(style.fontSize))
      report("text", [el], `squeezed into ${lines} lines of ${px(width)} px`);
  }

  return faults;
}

/** The key a fault is reported and excepted by: the same in every language. */
export function faultKey(screen, width, { kind, elements }) {
  return `${screen} @${width}: ${kind}: ${elements.join(" | ")}`;
}

/**
 * The line for a screen that would not open, with the whole message: the cause
 * of a timed-out click is in the call log below the first line.
 */
export function unopenedLine(screen, width, error) {
  return `${screen} @${width}: ${error.message}`;
}

/**
 * Sort findings against the exceptions: `found` maps a key to its measurement;
 * an exception is a `match` (part of the key) with a `reason`.
 */
export function judgeFaults(found, exceptions) {
  const given = (entry) => entry.match?.trim() && entry.reason?.trim();
  const valid = exceptions.filter(given);
  const excepted = (key) => valid.some((entry) => key.includes(entry.match));
  return {
    faults: [...found.keys()].filter((key) => !excepted(key)),
    idle: valid.filter(
      (entry) => ![...found.keys()].some((key) => key.includes(entry.match)),
    ),
    unreasoned: exceptions.filter((entry) => !given(entry)),
  };
}
