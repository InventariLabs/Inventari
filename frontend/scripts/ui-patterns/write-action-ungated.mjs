import { withoutComments } from "./lib.mjs";

/**
 * A module page that offers a write and never asks whether the account may. The
 * backend refuses, but only after the reader has filled the form.
 *
 * Deliberately narrow: it starts from module pages and accepts any evidence that
 * the question was asked (a hook, the read-only notice, a `canWrite` /
 * `canManage` prop). Whether the answer guards the right control is the
 * reviewer's job.
 *
 * It follows writing hooks and, transitively, the components a page renders,
 * including helpers under `pages/`. A component that asks for itself excuses the
 * page.
 *
 * Where it ends:
 * - A page that asks anywhere is excused whole, even with an ungated control in
 *   the same file.
 * - Navigating to a screen that writes counts only through a URL fragment
 *   (`#receive`, `#pick`, `#execute`, `#edit`; see `WRITE_FRAGMENT`, `GATES`).
 * - A write mounted through `<Slot>` arrives by name at render time, so the
 *   walk never reaches it.
 */

/** A page that reaches for a mutation, however the module spells it. */
const WRITES =
  /\.mutateAsync\s*\(|\.mutate\s*\(|\buseMutation\s*[(<]|\buseAppMutation\s*[(<]/;

/**
 * Fragments that open a modal which writes (`useDocumentDetailHashOpen`):
 * `#edit` saves a draft; `#receive`, `#pick` and `#execute` start a WMS session
 * with a POST. Built fragments (`#${type === "IN" ? "receive" : "pick"}`) count
 * too. Section anchors (`#module-data`, `#pack`) start nothing.
 */
const WRITE_FRAGMENT =
  /#(?:edit|receive|pick|execute)\b|#\$\{[^}]*(?:edit|receive|pick|execute)\b/;

/**
 * What can keep a fragment navigation off the screen: something that gates a
 * control. `<ReadOnlyNotice>` is only a caption. Matched as calls, so a leftover
 * import is not evidence.
 */
const GATES =
  /useCan[A-Z]\w*\s*\(|useHasPermission\s*\(|\bcanWrite\b|\bcanManage\b/;

/** The names a file pulls in from anywhere — one entry per imported binding. */
const IMPORTED_NAMES = /import\s*(?:type\s+)?{([^}]*)}\s*from/g;

/**
 * The hooks that write, so a page calling one counts as writing. Read per
 * export, not per file: a module keeps reads and writes side by side. One level
 * deep only: a hook calling a mutating hook is out of reach.
 */
function writingHooks(files) {
  const names = new Set();
  for (const file of files) {
    if (!/(^|\/)hooks\//.test(file.path)) continue;
    for (const piece of withoutComments(file.text).split(/\n\s*export\s/)) {
      const declared = /^(?:async\s+)?(?:function|const)\s+(use[A-Z]\w*)/.exec(
        piece,
      );
      if (declared && WRITES.test(piece)) names.add(declared[1]);
    }
  }
  return names;
}

/** Does this page call one of those hooks? */
function callsAWritingHook(text, hooks) {
  for (const [, bindings] of text.matchAll(IMPORTED_NAMES)) {
    for (const binding of bindings.split(",")) {
      const name = binding
        .trim()
        .split(/\s+as\s+/)[0]
        .trim();
      if (hooks.has(name) && new RegExp(`\\b${name}\\s*\\(`).test(text)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The local names a file takes from each `@/…` import, with the specifier so the
 * walk knows which file a name stands for. Value imports only.
 */
const IMPORTS = /import\s+(type\s+)?([^"']+?)\s+from\s+"(@\/[^"]+)"/g;

function importsIn(text) {
  const out = [];
  for (const [, typeOnly, clause, specifier] of text.matchAll(IMPORTS)) {
    if (typeOnly) continue;
    const names = [];
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const binding of named[1].split(",")) {
        const name = binding
          .trim()
          .split(/\s+as\s+/)
          .pop()
          .trim();
        if (name) names.push(name);
      }
    }
    const fallback = /^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause);
    if (fallback && !clause.trim().startsWith("{")) names.push(fallback[1]);
    if (names.length > 0) out.push({ specifier: specifier.slice(2), names });
  }
  return out;
}

/** The corpus file a `@/…` specifier names, if one exists. */
function resolveImport(byPath, specifier) {
  for (const candidate of [
    `${specifier}.tsx`,
    `${specifier}.ts`,
    `${specifier}/index.tsx`,
    `${specifier}/index.ts`,
  ]) {
    if (byPath.has(candidate)) return byPath.get(candidate);
  }
  return null;
}

/**
 * The component files this file renders: imports written as JSX tags. Pages are
 * skipped.
 */
function renderedFiles(file, byPath) {
  const text = withoutComments(file.text);
  const out = new Set();
  for (const { specifier, names } of importsIn(text)) {
    const target = resolveImport(byPath, specifier);
    if (!target) continue;
    if (/^modules\/[^/]+\/pages\//.test(target.path)) continue;
    if (names.some((name) => new RegExp(`<${name}(?=[\\s/>])`).test(text))) {
      out.add(target.path);
    }
  }
  return out;
}

/** Does this file reach for a mutation itself, or through one of its hooks? */
function writesItself(file, hooks) {
  const text = withoutComments(file.text);
  return (
    WRITES.test(text) ||
    WRITE_FRAGMENT.test(text) ||
    callsAWritingHook(text, hooks)
  );
}

/**
 * Whether a write sits somewhere under this component with nobody in the chain
 * asking. A component that asks for itself stops the walk.
 */
function ungatedWriteBelow(path, byPath, hooks, seen) {
  if (seen.has(path)) return false;
  seen.add(path);
  const file = byPath.get(path);
  if (!file) return false;
  if (writesItself(file, hooks)) {
    const text = withoutComments(file.text);
    // As on the page, a fragment needs a gate, not the notice (see `GATES`).
    return WRITE_FRAGMENT.test(text) ? !GATES.test(text) : !ASKS.test(text);
  }
  for (const child of renderedFiles(file, byPath)) {
    if (ungatedWriteBelow(child, byPath, hooks, seen)) return true;
  }
  return false;
}

/** Is any write reachable under this component, asked about or not? */
function anyWriteBelow(path, byPath, hooks, seen) {
  if (seen.has(path)) return false;
  seen.add(path);
  const file = byPath.get(path);
  if (!file) return false;
  if (writesItself(file, hooks)) return true;
  for (const child of renderedFiles(file, byPath)) {
    if (anyWriteBelow(child, byPath, hooks, seen)) return true;
  }
  return false;
}

/**
 * Any sign the page asked who is looking. `useCan…` covers module hooks such as
 * `useCanConfigureWorkflows` too.
 */
const ASKS =
  /useCan[A-Z]\w*|ReadOnlyNotice|useHasPermission|\bcanWrite\b|\bcanManage\b/;

/**
 * Pages that ask what no permission set can answer yet: they create the
 * membership the permissions are read from. Pages without a session are
 * exempted by `publicPages`.
 */
const EXEMPT = new Map([
  [
    // Runs before the account belongs anywhere: it is the screen that
    // creates the organization whose permissions every other page asks
    // about. There is nothing to ask yet.
    "modules/onboarding/pages/OnboardingPage.tsx",
    "creates the organization the permissions would be read from",
  ],
  [
    // Same shape: joining on an invitation code is what gives the account
    // an organization. Membership is the authorisation.
    "modules/settings/pages/JoinOrganizationPage.tsx",
    "joining is what grants the membership a permission would be read from",
  ],
]);

/**
 * Pages served without an account, read from each `modules/<name>/public.ts`:
 * the link is the whole authorisation. Read, not listed, so removing the
 * declaration restores the rule.
 */
function publicPages(files) {
  const pages = new Set();
  for (const file of files) {
    const module = file.path.match(/^(modules\/[^/]+)\/public\.ts$/)?.[1];
    if (!module) continue;
    for (const match of file.text.matchAll(/import\("\.\/([^"]+)"\)/g)) {
      pages.add(`${module}/${match[1]}.tsx`);
    }
  }
  return pages;
}

/**
 * Pages the route tree mounts only for an account that may write: the route's
 * keys (or its module's where it names none) are all write keys, so the question
 * is already answered. Excused only where every mention of the page is such a
 * route; a slot, settings section or lesser-keyed route is another door.
 */
function pagesBehindWriteKey(files) {
  const pages = new Set();
  for (const file of files) {
    const module = file.path.match(/^(modules\/[^/]+)\/module\.ts$/)?.[1];
    if (!module) continue;
    const text = withoutComments(file.text);
    const routesAt = text.search(/\broutes:\s*\[/);
    if (routesAt === -1) continue;
    const inherited = readKeys(ownText(text, routesAt)) ?? [];

    const writersOnly = (at) => {
      if (!/\bcomponent:\s*$/.test(text.slice(0, at))) return false;
      const route = ownText(text, at);
      if (!/\bpath:\s*"\//.test(route) || route.includes("...")) return false;
      const keys = readKeys(route) ?? inherited;
      return (
        keys.length > 0 &&
        keys.every((key) => /^["'][\w-]+:(?:write|manage)["']$/.test(key))
      );
    };
    for (const page of text.matchAll(LAZY_PAGE)) {
      const [declaration, name, path] = page;
      const mentions = [...text.matchAll(new RegExp(`\\b${name}\\b`, "g"))]
        .map((mention) => mention.index)
        .filter(
          (at) => at < page.index || at >= page.index + declaration.length,
        );
      if (mentions.length > 0 && mentions.every(writersOnly))
        pages.add(`${module}/${path}.tsx`);
    }
  }
  return pages;
}

/** `const ThingsPage = lazy(() => import("./pages/ThingsPage"))`. */
const LAZY_PAGE =
  /\bconst\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*import\(\s*"\.\/([^"]+)"/g;

/** The object literal around `at`, without the objects nested inside it. */
function ownText(text, at) {
  let start = at;
  for (let depth = 0; start > 0;) {
    start--;
    if (text[start] === "}") depth++;
    else if (text[start] === "{" && depth-- === 0) break;
  }
  let own = "";
  for (let i = start, depth = 0; i < text.length; i++) {
    if (text[i] === "}" && --depth === 0) break;
    if (depth === 1) own += text[i];
    if (text[i] === "{") depth++;
  }
  return own;
}

/**
 * The entries of an object's `readPermission`, quotes included; `null` when
 * absent. An unreadable value (a constant, a call) is an entry that is no key,
 * never an absent one.
 */
function readKeys(object) {
  if (!/\breadPermission\b/.test(object)) return null;
  const list = object.match(/\breadPermission:\s*\[([^\]]*)\]/)?.[1];
  if (list === undefined) return ["unread"];
  return list
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Controls that hand the click to the page above (`<Button onClick={onEdit}>`):
 * the file has no mutation, and the page already "asks", so only this finds an
 * ungated one.
 */
const PROP_CLICK =
  /onClick=\{\s*on(?:Edit|Duplicate|Complete|Start|Finish|Delete|Remove|Add|Create|Save|Submit|Confirm|Apply|Receive|Pick|Execute|Move|Reverse|Archive|Restore|Import|Adjust)\w*\s*\}/;

/** The first `>` of a tag that is not inside a `{…}` expression. */
function tagEnd(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ">" && depth === 0 && text[i - 1] !== "=") return i;
  }
  return text.length;
}

/**
 * Whether the gate decides something (operator, ternary, negation or `if`)
 * rather than only being passed on. An early `if (!canWrite) return null` guards
 * the whole file.
 */
const GUARD =
  /(?:\bcan(?:Write|Manage)\w*|\buseCan\w+\s*\([^)]*\))\s*(?:&&|\|\||\?(?!\.))|(?:&&|\|\||\?)\s*!?\s*can(?:Write|Manage)\w*\b|!\s*can(?:Write|Manage)\w*\b|\bif\s*\([^)]*\bcan(?:Write|Manage)\w*/;
const EARLY_RETURN =
  /\bif\s*\(\s*!\s*can(?:Write|Manage)\w*[^)]*\)\s*(?:\{\s*)?return\b/;

/**
 * The line each enclosing `{…}` or `(…)` opens on, back to the start of the
 * file, where `{canWrite && (` says what the control depends on.
 */
function enclosingOpeners(text, at) {
  const lines = [];
  const closers = [];
  for (let i = at - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ")" || ch === "}") closers.push(ch);
    else if (ch === "(" || ch === "{") {
      if (closers.length > 0) closers.pop();
      else {
        const start = text.lastIndexOf("\n", i) + 1;
        const end = text.indexOf("\n", i);
        lines.push(text.slice(start, end === -1 ? text.length : end));
      }
    }
  }
  return lines;
}

/**
 * Components gated one hop away, in the same file or by the state that renders
 * them, each with its reason.
 */
const GATED_ELSEWHERE = new Map([
  [
    "modules/shopping_lists/components/ShoppingListCard.tsx",
    "the save button exists only while renaming, which the gated menu starts",
  ],
  [
    "modules/inventory/components/StockActionSheet.tsx",
    "the page withholds the handler from an account that may not write",
  ],
  [
    "modules/warehouse/components/DocumentActionButtons.tsx",
    "the row is mounted only inside the `canWrite` branch of the same file",
  ],
]);

/** The leaf components under `modules/*\/components/` that offer a write. */
const COMPONENT = /^modules\/[^/]+\/components\/(?:[^/]+\/)*[^/]+\.tsx$/;

/** A screen the router mounts directly, and whose own rule is above. */
const ROUTED_PAGE = /^modules\/[^/]+\/pages\/[^/]+\.tsx$/;

/**
 * A page's own helper under `pages/`: rendered, not routed. `renderedFiles`
 * stops at `pages/`, so it needs its own check.
 */
const NESTED_PAGE = /^modules\/[^/]+\/pages\/.+\/[^/]+\.tsx$/;

/** A prop that hands a permission answer to the component it mounts. */
const GATE_PROP = /\bcan(?:Write|Manage)\w*\s*=/;

/** A sheet or modal whose open state the parent owns, and so gates. */
const OPEN_PROP = /\b(?:open|isOpen|visible|show|onClose|onOpenChange)\s*=/;

/** Is this JSX mount inside a condition rather than on the screen? */
function conditionalMount(text, at) {
  return enclosingOpeners(text, at).some(
    (line) => /\{\s*[^}]*&&/.test(line) || /\{\s*[^}]*\?/.test(line),
  );
}

/**
 * Writer mounts in such a helper that no question in the file guards. Its own
 * ask does not excuse them: it may ask `maker:write` and mount an editor that
 * needs `maker:manage`. Guarded means the question encloses the mount or is
 * passed down as a prop, or the parent owns the open state.
 */
function ungatedWriterMounts(file, byPath, hooks) {
  const text = withoutComments(file.text);
  if (EARLY_RETURN.test(text)) return false;
  if (writesItself(file, hooks) && !ASKS.test(text)) return true;

  for (const { specifier, names } of importsIn(text)) {
    const target = resolveImport(byPath, specifier);
    if (!target || target.path === file.path) continue;
    if (ROUTED_PAGE.test(target.path)) continue;
    const childText = withoutComments(target.text);
    if (ASKS.test(childText) || !/<Button(?=[\s/>])/.test(childText)) continue;
    if (!anyWriteBelow(target.path, byPath, hooks, new Set())) continue;
    for (const name of names) {
      for (const tag of text.matchAll(new RegExp(`<${name}(?=[\\s/>])`, "g"))) {
        const open = text.slice(tag.index, tagEnd(text, tag.index));
        if (GUARD.test(open) || GATE_PROP.test(open) || OPEN_PROP.test(open))
          continue;
        if (conditionalMount(text, tag.index)) continue;
        return true;
      }
    }
  }
  return false;
}

/**
 * A component that names a permission but does not let it decide whether a write
 * is offered. Reads only files that mention the question (the page rule covers
 * the rest). A control is a button whose click is a prop callback, or a writing
 * `…Action` component of this module that does not ask for itself.
 */
export function ungatedControls(file, byPath, hooks) {
  const text = withoutComments(file.text);
  if (!GATES.test(text) || EARLY_RETURN.test(text)) return [];

  const found = [];
  const unguarded = (at) =>
    !enclosingOpeners(text, at).some((line) => GUARD.test(line));

  for (const match of text.matchAll(/<Button(?=[\s/>])/g)) {
    const tag = text.slice(match.index, tagEnd(text, match.index));
    if (PROP_CLICK.test(tag) && !GUARD.test(tag) && unguarded(match.index))
      found.push(tag);
  }

  const seen = new Set();
  for (const { specifier, names } of importsIn(text)) {
    const target = resolveImport(byPath, specifier);
    if (!target || target.path === file.path) continue;
    if (!COMPONENT.test(target.path) || ASKS.test(withoutComments(target.text)))
      continue;
    if (!anyWriteBelow(target.path, byPath, hooks, new Set())) continue;
    for (const name of names.filter((n) => n.endsWith("Action"))) {
      const tag = new RegExp(`<${name}(?=[\\s/>])`).exec(text);
      if (tag && !seen.has(name) && unguarded(tag.index)) {
        seen.add(name);
        found.push(name);
      }
    }
  }
  return found;
}

export default {
  name: "write-action-ungated",
  // Hooks are `.ts`; the pages' own corpus stops at `.tsx` and would hide
  // every write this rule now follows.
  corpus: "scripts",
  says:
    "A module page calls a mutation — or opens a write flow through a route " +
    "fragment — and never names a permission, or a component takes the " +
    "permission and then offers a write outside the question it asks. The " +
    "backend refuses correctly, but only after the reader has done the work.",
  advice:
    '  const canWrite = useCanWrite("warehouse");\n' +
    "  …\n" +
    '  <ReadOnlyNotice module="warehouse" />\n' +
    "  {canWrite && <Button onClick={…}>Add</Button>}\n\n" +
    "`ReadOnlyNotice` renders nothing for an account that holds the right, so\n" +
    "it can sit unconditionally at the top of the page. Use `useCanManage`\n" +
    "for the settings a module guards with its own `:manage` key.",

  run(files) {
    const unauthenticated = publicPages(files);
    const behindWriteKey = pagesBehindWriteKey(files);

    const hooks = writingHooks(files);
    const byPath = new Map(files.map((file) => [file.path, file]));

    const considered = files.filter((file) => {
      // Only files directly in `pages/` are screens; nested ones are rendered
      // by the screen, which is where the question belongs.
      if (!/^modules\/[^/]+\/pages\/[^/]+\.tsx$/.test(file.path)) return false;
      if (EXEMPT.has(file.path) || unauthenticated.has(file.path)) return false;
      if (writesItself(file, hooks)) return true;
      return [...renderedFiles(file, byPath)].some((path) =>
        anyWriteBelow(path, byPath, hooks, new Set()),
      );
    });

    const findings = considered
      .filter((file) => {
        if (behindWriteKey.has(file.path)) return false;
        const text = withoutComments(file.text);
        // A fragment navigation is excused only by evidence that can gate a
        // control; the read-only notice beside it explains the screen.
        if (WRITE_FRAGMENT.test(text)) return !GATES.test(text);
        if (ASKS.test(text)) return false;
        if (writesItself(file, hooks)) return true;
        return [...renderedFiles(file, byPath)].some((path) =>
          ungatedWriteBelow(path, byPath, hooks, new Set()),
        );
      })
      .map((file) => file.path);

    // The component half: a threaded gate that guards nothing.
    const components = files.filter((file) => COMPONENT.test(file.path));
    const ungated = components
      .filter((file) => !GATED_ELSEWHERE.has(file.path))
      .filter((file) => ungatedControls(file, byPath, hooks).length > 0)
      .map((file) => file.path);

    // A page helper that mounts a writer without guarding it: the page rule
    // stops at `pages/`, so these would otherwise be read by neither half.
    const nested = files
      .filter((file) => NESTED_PAGE.test(file.path))
      .filter((file) => ungatedWriterMounts(file, byPath, hooks))
      .map((file) => file.path);

    return {
      considered: considered.length,
      findings: [...new Set([...findings, ...ungated, ...nested])],
    };
  },
};
