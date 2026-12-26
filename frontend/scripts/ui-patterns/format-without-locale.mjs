import { lineAt, withoutComments } from "./lib.mjs";

/**
 * A locale left to the runtime: `undefined`, or `navigator.language`, which
 * is the browser's language and not the interface's.
 */
const RUNTIME_LOCALE = "(?:undefined\\b|navigator\\s*\\.\\s*languages?\\b)";

/**
 * A locale passed as `undefined`; `\s*` crosses newlines. A bare
 * `toLocaleString()` is deliberately not matched: its one use is the timestamp
 * in the stock-take CSV export, which is file data.
 */
const TO_LOCALE_STRING = new RegExp(
  `\\.toLocale(?:Date|Time)?String\\(\\s*${RUNTIME_LOCALE}`,
  "g",
);

/**
 * `Intl.DateTimeFormat().resolvedOptions().timeZone` asks for the zone, which
 * has no language in it — the one empty call that is the right call.
 */
const TIME_ZONE_READ = "\\s*\\.\\s*resolvedOptions\\(\\s*\\)\\s*\\.\\s*timeZone\\b";

/**
 * The constructor spelling. An empty `new Intl.NumberFormat()` has no
 * machine-file use to spare.
 */
const INTL_CONSTRUCTOR = new RegExp(
  `\\bIntl\\s*\\.\\s*(?:NumberFormat|DateTimeFormat)\\(\\s*(?:\\)(?!${TIME_ZONE_READ})|${RUNTIME_LOCALE})`,
  "g",
);

export default {
  name: "format-without-locale",
  corpus: "scripts",
  says:
    "`toLocaleString(undefined, …)`, `new Intl.NumberFormat()` and a locale " +
    "read from `navigator.language` ask the runtime for its own language, " +
    "which is the browser's, not the interface's. A Polish screen then " +
    "writes the American number for everyone whose browser is English — and " +
    "looks correct to the one reader who cannot see it, whose browser is " +
    "Polish too.",
  advice:
    "Name the reader's language — `date.toLocaleDateString(i18n.language,\n" +
    "…)` — or use the shared formatter, which reads `i18next.language`\n" +
    "itself: `formatNumberLocale`, `formatPercentLocale`,\n" +
    "`formatQuantityLocale`, `formatQuantityLocaleWithUnit`, `formatMoney`,\n" +
    "`formatDate`, `formatDateMedium`, `formatDateTime`. A value inside an\n" +
    "`<input value=…>` is a figure being edited, not one being read, and is\n" +
    "not reported.",

  run(files) {
    const considered = files.filter(
      (f) => f.text.includes("toLocale") || f.text.includes("Intl"),
    );
    const findings = [];

    for (const file of considered) {
      const text = withoutComments(file.text);
      const lines = new Set();
      for (const pattern of [TO_LOCALE_STRING, INTL_CONSTRUCTOR])
        for (const match of text.matchAll(pattern))
          lines.add(lineAt(text, match.index));
      for (const line of [...lines].sort((a, b) => a - b))
        findings.push(`${file.path}:${line}`);
    }

    return { considered: considered.length, findings };
  },
};
