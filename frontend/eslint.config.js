import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";
import { readFileSync } from "node:fs";

// ─── Local rule: an unowned timer outlives everything ────────────────────
// A setTimeout/setInterval armed outside an effect keeps firing after its
// component is gone — and after a test environment is torn down, where
// `document` disappears exactly like `window`, so "touches only DOM" is NOT
// a safety reason (the third round of this bug class taught both halves).
// Outside an effect the timer must be owned: id held in a ref, cleared on
// unmount. The rule default-denies and `scripts/timer-exceptions.json`
// carries the deliberate sites, each with a reason.
const timerExceptions = JSON.parse(
  readFileSync(new URL("./scripts/timer-exceptions.json", import.meta.url), "utf8"),
);

const a11yBaselineFiles = Object.keys(
  JSON.parse(
    readFileSync(new URL("./scripts/a11y-baseline.json", import.meta.url), "utf8"),
  ).files,
);

const complexityBaselineFiles = Object.keys(
  JSON.parse(
    readFileSync(
      new URL("./scripts/function-baseline.json", import.meta.url),
      "utf8",
    ),
  ).complexity,
);

// ─── Local rule: an icon-only button needs a name ────────────────────────
// `recommended` has no rule that asks a button for a name, and the plugin's
// control-has-associated-label treats any capitalised child (`<X />`) as
// possibly carrying a label, so a button holding nothing but an icon passes
// it. This rule reads the markup the way a screen reader meets it: a
// <button> / <Button> whose children are only self-closing elements (icons)
// needs an aria-label, aria-labelledby or title. Text, an expression, a
// nested element with children (an sr-only span) or a props spread may carry
// the name, so any of those ends the check. It lives in the jsx-a11y
// namespace, so scripts/check-a11y-baseline.mjs freezes its findings with the
// plugin's own.
const BUTTON_ELEMENTS = new Set(["button", "Button"]);
const NAME_ATTRIBUTES = new Set(["aria-label", "aria-labelledby", "title"]);

const iconOnlyControlName = {
  meta: {
    type: "problem",
    docs: {
      description: "a button whose children are only icons needs an accessible name",
    },
    schema: [],
    messages: {
      unnamed:
        "This button holds only an icon, so a screen reader announces just \"button\". Give it aria-label={t(...)} (UI_GUIDELINES: icon buttons).",
    },
  },
  create(context) {
    const hasOnlyIcons = (children) =>
      children.length > 0 &&
      children.every(
        (child) =>
          (child.type === "JSXText" && child.value.trim() === "") ||
          (child.type === "JSXElement" && child.openingElement.selfClosing),
      ) &&
      children.some((child) => child.type === "JSXElement");

    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (
          opening.name.type !== "JSXIdentifier" ||
          !BUTTON_ELEMENTS.has(opening.name.name)
        ) {
          return;
        }
        if (!hasOnlyIcons(node.children)) return;
        const mayBeNamed = opening.attributes.some(
          (attr) =>
            attr.type === "JSXSpreadAttribute" ||
            (attr.name.type === "JSXIdentifier" && NAME_ATTRIBUTES.has(attr.name.name)),
        );
        if (!mayBeNamed) context.report({ node: opening, messageId: "unnamed" });
      },
    };
  },
};

// ─── Local rule: a clickable row needs a keyboard route ──────────────────
// `recommended` counts a table row or cell as interactive, and reads nothing
// into a component such as <Card>, so a click handler on either passes it with
// no way in from the keyboard. Here such an element must have its own tabIndex
// and onKeyDown, or hold something that does what its click does: a link to the
// same place, or a control calling the same function. A <div> or <li> is
// click-events-have-key-events' own.
const ROW_ELEMENTS = new Set([
  "tr",
  "td",
  "th",
  "Th",
  "TableRow",
  "TableCell",
  "Card",
]);
const ROUTE_ATTRIBUTES = new Set([
  "onClick",
  "onChange",
  "onOpen",
  "onSelect",
  "to",
  "href",
]);
// What a row's handler calls on the way to what it does.
const NOT_AN_ACTION =
  /(^|\.)(stopPropagation|preventDefault|closest|contains|openOnRowClick)$/;

const rowKeyboardRoute = {
  meta: {
    type: "problem",
    docs: {
      description: "a clickable table row or card needs a keyboard route",
    },
    schema: [],
    messages: {
      noRoute:
        "Only a pointer can use this click. Put a link or a button in it that does the same (to the same address, or calling the same function), or give it tabIndex and onKeyDown.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    const visit = (node, found) => {
      found(node);
      for (const key of source.visitorKeys[node.type] ?? []) {
        for (const child of [node[key]].flat()) {
          if (child) visit(child, found);
        }
      }
    };

    const actionsOf = (handler) => {
      if (handler.type === "Identifier" || handler.type === "MemberExpression") {
        return [source.getText(handler)];
      }
      const actions = [];
      visit(handler, (node) => {
        if (node.type !== "CallExpression") return;
        const callee = source.getText(node.callee);
        if (NOT_AN_ACTION.test(callee)) return;
        // A navigation is the same when it goes to the same address.
        actions.push(
          callee === "navigate" && node.arguments[0]
            ? source.getText(node.arguments[0])
            : callee,
        );
      });
      return actions;
    };

    const names = (text, action) =>
      new RegExp(
        `(?<![\\w.])${action.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`,
      ).test(text);

    return {
      JSXElement(node) {
        const { name, attributes } = node.openingElement;
        if (name.type !== "JSXIdentifier" || !ROW_ELEMENTS.has(name.name)) {
          return;
        }
        const attribute = (wanted) =>
          attributes.find((a) => a.name?.name === wanted);
        const click = attribute("onClick")?.value?.expression;
        if (!click) return;
        if (attribute("tabIndex") && attribute("onKeyDown")) return;
        const actions = actionsOf(click);
        if (actions.length === 0) return;

        let routed = false;
        for (const child of node.children) {
          visit(child, (inner) => {
            if (
              inner.type !== "JSXAttribute" ||
              !ROUTE_ATTRIBUTES.has(inner.name.name) ||
              !inner.value
            ) {
              return;
            }
            const text = source.getText(inner.value);
            routed ||= actions.some((action) => names(text, action));
          });
        }
        if (!routed) {
          context.report({ node: node.openingElement, messageId: "noRoute" });
        }
      },
    };
  },
};

const jsxA11yWithLocalRules = {
  ...jsxA11y,
  rules: {
    ...jsxA11y.rules,
    "icon-only-control-name": iconOnlyControlName,
    "row-keyboard-route": rowKeyboardRoute,
  },
};

const a11yRules = {
  ...jsxA11y.flatConfigs.recommended.rules,
  "jsx-a11y/icon-only-control-name": "error",
  "jsx-a11y/row-keyboard-route": "error",
};

const timersInEffects = {
  meta: {
    type: "problem",
    docs: {
      description:
        "setTimeout/setInterval outside an effect must be owned (id in a ref, cleared on unmount)",
    },
    schema: [
      {
        type: "object",
        properties: {
          allowed: {
            type: "object",
            additionalProperties: { type: "integer", minimum: 0 },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      timerOutsideEffect:
        "{{fn}} is armed outside a useEffect/useLayoutEffect, so nobody owns it: it keeps firing after the component is gone — and after a test-environment teardown, where `document` vanishes exactly like `window` (touching only DOM is not a reason). Hold the id in a ref and clear it on unmount, move it into an effect, or — if the site is genuinely owned — add the file to scripts/timer-exceptions.json with the reason.",
      timerBeyondException:
        "{{fn}} is one unowned site more than this file's exception declares ({{allowed}}): the reason in scripts/timer-exceptions.json covers exactly {{allowed}} site(s), so this one is new — own it (id in a ref, cleared on unmount) or update the entry's `sites` with the reason extended.",
    },
  },
  create(context) {
    const allowed = context.options[0]?.allowed ?? {};
    const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);
    const TIMER_FNS = new Set(["setTimeout", "setInterval"]);

    const calleeName = (callee) => {
      if (callee.type === "Identifier") return callee.name;
      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier"
      ) {
        return callee.property.name;
      }
      return null;
    };

    const insideEffect = (node) => {
      for (let cur = node.parent; cur; cur = cur.parent) {
        if (
          cur.type === "CallExpression" &&
          EFFECT_HOOKS.has(calleeName(cur.callee) ?? "")
        ) {
          return true;
        }
      }
      return false;
    };

    // Unowned sites are counted per file and judged at program exit: an
    // excepted file passes with exactly the number of sites its entry
    // declares, and every site beyond that number turns red — so a NEW timer
    // in a listed file is caught just like one in a fresh file.
    const unowned = [];
    const filename = context.filename ?? context.getFilename();
    const entry = Object.keys(allowed).find((p) => filename.endsWith(p));
    const declared = entry !== undefined ? allowed[entry] : 0;

    return {
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (!name || !TIMER_FNS.has(name)) return;
        if (insideEffect(node)) return;
        unowned.push(node);
      },
      "Program:exit"() {
        for (const node of unowned.slice(declared)) {
          context.report({
            node,
            messageId: entry !== undefined ? "timerBeyondException" : "timerOutsideEffect",
            data: { fn: calleeName(node.callee), allowed: declared },
          });
        }
      },
    };
  },
};

// ─── Local rule: a path that climbs three levels goes through `@/` ───────
// `no-restricted-imports` cannot carry this: the overrides below replace or
// switch off its options for most of the tree. The module mocks of vitest
// name a module the way an import does. An `import.meta.glob` pattern and a
// path handed to the file system name files, not modules, and are not read.
const MOCK_FNS = new Set([
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
  "importActual",
  "importMock",
]);

const noDeepRelativeImport = {
  meta: {
    type: "problem",
    docs: { description: "an import three or more levels up uses the @/ alias" },
    schema: [],
    messages: {
      deep: 'Import "{{path}}" through the @/ alias: a path three or more levels up breaks when either file moves (frontend/AGENTS.md §5).',
    },
  },
  create(context) {
    const check = (source) => {
      if (
        typeof source?.value === "string" &&
        source.value.startsWith("../../../")
      ) {
        context.report({
          node: source,
          messageId: "deep",
          data: { path: source.value },
        });
      }
    };
    const checkSource = (node) => check(node.source);
    return {
      ImportDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ExportAllDeclaration: checkSource,
      ImportExpression: checkSource,
      TSImportType: checkSource,
      "CallExpression[callee.object.name='vi']"(node) {
        if (MOCK_FNS.has(node.callee.property.name)) check(node.arguments[0]);
      },
    };
  },
};

// ─── Local rule: a refusal is read by one reader ─────────────────────────
// `x.response.data` and `x.response.status` skip what `lib/errors` knows: a 5xx
// detail is not for the screen, an ended session carries its status without a
// response. A success is `response.data`, one member shorter, and passes.
const noHandReadErrorResponse = {
  meta: {
    type: "problem",
    docs: { description: "a server error is read through @/lib/errors" },
    schema: [],
    messages: {
      hand: "Read a server error through @/lib/errors (extractApiError, extractApiErrorDetail, extractApiErrorCode, apiErrorStatus), not from its response by hand.",
    },
  },
  create(context) {
    const read = new Set(["data", "status"]);
    // `error.response!` and `(error as T).response` are the same read.
    const unwrap = (node) =>
      node?.type === "TSNonNullExpression" || node?.type === "TSAsExpression"
        ? unwrap(node.expression)
        : node;
    const isResponseOf = (node) => {
      const inner = unwrap(node);
      return (
        inner?.type === "MemberExpression" &&
        inner.property.name === "response"
      );
    };
    const takes = (pattern) =>
      pattern.type === "ObjectPattern" &&
      pattern.properties.some((property) => read.has(property.key?.name));
    return {
      MemberExpression(node) {
        if (read.has(node.property.name) && isResponseOf(node.object)) {
          context.report({ node, messageId: "hand" });
        }
      },
      VariableDeclarator(node) {
        if (takes(node.id) && isResponseOf(node.init)) {
          context.report({ node, messageId: "hand" });
        }
      },
    };
  },
};

const localRules = {
  rules: {
    "timers-in-effects": timersInEffects,
    "no-deep-relative-import": noDeepRelativeImport,
    "no-hand-read-error-response": noHandReadErrorResponse,
  },
};

export default tseslint.config(
  // ─── Global ignores (replaces .eslintignore) ───────────────────────────
  {
    ignores: [
      "node_modules/**",
      "coverage/**",
      "dist/**",
      // Written by a browser run: the HTML report carries Playwright's built
      // trace viewer.
      "playwright-report/**",
      "vite.config.ts",
      "frontend/**",
      // Root-level utility scripts (CommonJS/ESM, not part of the app).
      // scripts/ stays outside ESLint on purpose — these
      // are Node-run gates, and most carry their own vitest spec
      // (`*.test.mjs` beside them), so their correctness is enforced by
      // those specs, not by the app-oriented lint.
      "*.cjs",
      "*.mjs",
      "*.js",
      "scripts/**",
    ],
  },

  // ─── Base recommended configs (TS/TSX only) ────────────────────────────
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // ─── Project config ────────────────────────────────────────────────────
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      "react-hooks": reactHooks,
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      // Keep hooks rules strict
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      // TypeScript tweaks
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": "off",
      "no-console": ["warn", { allow: ["error"] }],
      // A function is measured by its branches, not by its length: a line
      // count, per file or per function, forces splits by number rather than
      // by responsibility. 20 is ESLint's own default. A function already over
      // it is frozen at its number in scripts/function-baseline.json.
      complexity: ["error", { max: 20 }],

      // Architecture boundary: core components must not import from modules.
      // Modules inject UI via the Slot system instead.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/modules/*"],
              importNamePattern: ".*",
              message:
                'Core components must not import from modules. Use <Slot name="..."> instead.',
            },
          ],
        },
      ],
    },
  },

  // ─── Baseline: the files that still hold a function over the limit ─────
  // The files scripts/function-baseline.json names. The whole file is relaxed
  // here, and check-function-baseline.mjs re-lints it with the limit on, so a
  // frozen function may not grow and a new one beside it is measured too.
  ...(complexityBaselineFiles.length
    ? [
        {
          name: "baseline:complexity-function-ratchet",
          files: complexityBaselineFiles,
          rules: {
            complexity: "off",
          },
        },
      ]
    : []),

  // ─── Accessibility: jsx-a11y recommended rules on product markup ───────
  // Test files are left out on purpose: specs render stand-in components
  // whose markup is not what a user meets. The files that still carry a
  // finding are relaxed by the baseline block below, and
  // scripts/check-a11y-baseline.mjs freezes what each one still holds.
  {
    name: "a11y:jsx-a11y",
    files: ["src/**/*.tsx"],
    ignores: ["src/**/*.test.*", "src/test/**", "src/__mocks__/**"],
    plugins: { "jsx-a11y": jsxA11yWithLocalRules },
    rules: a11yRules,
  },

  // ─── Baseline: grandfathered files for jsx-a11y ────────────────────────
  // The files listed in scripts/a11y-baseline.json still hold a finding.
  // check-a11y-baseline.mjs lints the tree with this block dropped and
  // freezes each file's count per rule, so a frozen finding may not
  // multiply, a new one in a listed file is caught, and an entry that
  // silences nothing fails the run. Nothing but `--write-baseline` adds an
  // entry, and it is the entry that shows in the diff as debt.
  ...(a11yBaselineFiles.length
    ? [
        {
          name: "baseline:jsx-a11y-ratchet",
          files: a11yBaselineFiles,
          rules: Object.fromEntries(
            Object.keys(a11yRules).map((rule) => [
              rule,
              "off",
            ]),
          ),
        },
      ]
    : []),

  // ─── Override: module files — imports from siblings allowed ────────────
  {
    files: ["src/modules/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": "off",
    },
  },

  // ─── Override: test files — relaxed rules ──────────────────────────────
  {
    files: [
      "src/test/**/*.{ts,tsx}",
      "**/*.test.{ts,tsx}",
      "**/*.spec.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": "off",
      "@typescript-eslint/no-explicit-any": "warn",
      complexity: "off",
    },
  },

  // ─── Override: E2E test infrastructure ─────────────────────────────────
  {
    files: ["tests/e2e/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-console": "off",
      "@typescript-eslint/no-explicit-any": "off",
      complexity: "off",
      // E2E fixtures are not React components — hooks rule is a false positive
      "react-hooks/rules-of-hooks": "off",
      // Playwright test patterns assign values between steps for readability
      "no-useless-assignment": "off",
    },
  },

  // ─── Override: unit-test infrastructure ────────────────────────────────
  {
    // The console gate (src/test/consoleGate.ts) is the one place that takes
    // console.error and console.warn over on purpose, and the baseline writer
    // reports what it merged. Product code keeps the rule.
    files: ["src/test/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-console": "off",
    },
  },

  // ─── Override: i18n config and the slot contract — module type info ────
  // Both are core files that describe module-owned data rather than import
  // module UI: the i18n config names module manifests, the slot map types
  // the payloads modules exchange through <Slot>. Type-only imports; no
  // module code runs here.
  {
    files: ["src/i18n/config.ts", "src/lib/moduleRegistry/slotProps.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },

  // ─── Local rule: deep relative imports go through `@/`, tests included ─
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "local-rules": localRules },
    rules: { "local-rules/no-deep-relative-import": "error" },
  },

  // ─── Local rule: server errors are read through lib ──────────────────
  // Test files build refusals and assert on them, so they are not judged.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/lib/**",
      "src/**/*.test.*",
      "src/**/__tests__/**",
      "src/test/**",
      "src/__mocks__/**",
    ],
    plugins: { "local-rules": localRules },
    rules: { "local-rules/no-hand-read-error-response": "error" },
  },

  // ─── Local rule: timers outside effects must be owned ──────────────────
  // Test files are excluded on purpose: specs arm timers deliberately under
  // fake timers, and the app-oriented lint does not judge them.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.*", "src/test/**", "src/__mocks__/**"],
    plugins: { "local-rules": localRules },
    rules: {
      "local-rules/timers-in-effects": [
        "error",
        {
          allowed: Object.fromEntries(
            timerExceptions.exceptions.map((e) => [e.path, e.sites ?? 0]),
          ),
        },
      ],
    },
  },

  // ─── Override: mock files and test utilities ───────────────────────────
  {
    files: ["src/__mocks__/**/*.{ts,tsx}", "src/test/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },

  // ─── Override: App shell files (Layout, App) — module imports OK ───────
  {
    files: ["src/components/Layout.tsx", "src/App.tsx"],
    rules: {
      "no-restricted-imports": "off",
    },
  },

  // ─── Override: legacy hooks re-exports ─────────────────────────────────
  {
    files: ["src/hooks/**/*.{ts,tsx}", "src/hooks/useUoms.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },

  // ─── Override: Shell header enforcement ──────────────────────────────
  // Module pages MUST use useModulePageHeader() instead of rendering their
  // own <h1> headings. Detail pages are exempt.
  {
    files: ["src/modules/**/*.tsx"],
    ignores: [
      "**/*.test.tsx",
      "**/*.spec.tsx",
      "**/onboarding/pages/OnboardingPage.tsx",
      "**/settings/pages/SettingsPage.tsx",
      "**/settings/components/AppStore.tsx",
      "**/spaces/components/StorageDetailHeader.tsx",
      "**/stock_takes/components/StockTakeHeader.tsx",
      "**/launcher/components/Launcher.tsx",
      "**/recipes/components/RecipePrintView.tsx",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/components/ui/PageContainer",
              message:
                'Module pages inside ModuleShell/SettingsShell must not use PageContainer — the shell owns padding. Return <div className="space-y-6"> instead.',
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXElement[openingElement.name.name='h1']",
          message:
            "FORBIDDEN: <h1> in module pages. Use useModulePageHeader() to let the Shell render the page title. Zero exceptions.",
        },
        {
          selector: "JSXElement[openingElement.name.name='button']",
          message:
            "Prefer <Button> from '@/components/ui/Button' over raw <button> for consistent styling, accessibility, and maintainability. If the use case requires custom sizing not covered by Button variants, add an eslint-disable comment with justification.",
        },
      ],
    },
  },

  // ─── Override: ListControlBar enforcement (pages/*.tsx) ──────────────
  {
    files: ["src/modules/**/pages/*.tsx"],
    ignores: [
      "**/*.test.tsx",
      "**/*.spec.tsx",
      "**/onboarding/pages/OnboardingPage.tsx",
      "**/settings/pages/SettingsPage.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXElement[openingElement.name.name='h1']",
          message:
            "FORBIDDEN: <h1> in module pages. Use useModulePageHeader() to let the Shell render the page title. Zero exceptions.",
        },
        {
          selector: "JSXElement[openingElement.name.name='button']",
          message:
            "Prefer <Button> from '@/components/ui/Button' over raw <button> for consistent styling, accessibility, and maintainability. If the use case requires custom sizing not covered by Button variants, add an eslint-disable comment with justification.",
        },
        {
          selector:
            "JSXElement[openingElement.name.name='input'] > JSXOpeningElement:not(:has(JSXAttribute[name.name='type']))",
          message:
            'FORBIDDEN: raw <input> (no type) in page components. Use <Input> from \'@/components/ui/Input\' or <ListControlBar search={{...}}> instead.',
        },
        {
          selector:
            "JSXElement[openingElement.name.name='input'] > JSXOpeningElement > JSXAttribute[name.name='type'][value.value='text']",
          message:
            'FORBIDDEN: raw <input type="text"> in page components. Use <Input> from \'@/components/ui/Input\' or <ListControlBar search={{...}}> instead.',
        },
        {
          selector: "JSXElement[openingElement.name.name='select']",
          message:
            "FORBIDDEN: raw <select> in page components. Use <NativeSelect> from '@/components/ui/NativeSelect' for option-based selects, or <Select> for icon/color pickers, or <ListControlBar primaryTabs={{...}}> instead.",
        },
      ],
    },
  },

  // ─── Override: Design system <Button> for shell components ───────────
  {
    files: ["src/components/*.tsx"],
    ignores: ["**/*.test.tsx", "**/*.spec.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXElement[openingElement.name.name='button']",
          message:
            "Prefer <Button> from '@/components/ui/Button' over raw <button> for consistent styling, accessibility, and maintainability.",
        },
      ],
    },
  },
);
