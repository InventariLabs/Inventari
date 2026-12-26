import { withoutComments } from "./lib.mjs";

/**
 * A list whose failed read renders as an empty one: `const { data: rules = [] }`
 * turns every query outcome into the same value, so the screen claims "nothing
 * here" about a request that never arrived.
 *
 * Claimed only for the pair: a defaulted array, and an empty state over that
 * array (or one built from it), with nothing in the file reading whether the
 * read succeeded. A default feeding a picker is fine. One file at a time: a
 * default in the parent with the `EmptyState` in a child is not seen.
 */

/**
 * `data = []` and `data: rules = []`, capturing the name. Two regexes: a shared
 * `/g/` one carries `lastIndex` from `test` into `matchAll` and skips files.
 */
const HAS_DEFAULT = /\bdata\s*(?::\s*\w+)?\s*=\s*\[\]/;
const DEFAULTED = /\bdata\s*(?::\s*(\w+))?\s*=\s*\[\]/g;

/** Any of the ways a file can be seen to look at the outcome. */
const LOOKS_AT_THE_OUTCOME = /\bisError\b|QueryError|QueryFailure|QueryResult/;

/**
 * An array the component builds itself: `const events = []`. A `useState`
 * destructure does not match: state the read never fed claims nothing.
 */
const BUILT_HERE = /\bconst\s+(\w+)\s*(?::[^=;\n]+)?=\s*\[\]/g;

export default {
  name: "failure-as-empty",
  says:
    "A query unpacked as `data = []` and rendered through an empty state " +
    "turns a failed read into `nothing here yet`. Read `isError` and render " +
    "`QueryFailure`.",
  advice:
    "  const { data: rules = [], isLoading, isError, error, refetch } = useRules();\n" +
    "  …\n" +
    "  {isError ? (\n" +
    "    <QueryFailure error={error} onRetry={() => refetch()} />\n" +
    "  ) : isLoading ? (\n" +
    "    <LoadingSpinner />\n" +
    "  ) : rules.length === 0 ? (\n" +
    "    <EmptyState … />\n" +
    "  ) : (\n" +
    "    …\n" +
    "  )}\n\n" +
    "`QueryFailure` also separates a refusal from a malfunction, and withholds\n" +
    "the retry button on a 403.",

  run(files) {
    const considered = files.filter(
      (file) =>
        file.path.endsWith(".tsx") &&
        !file.path.includes(".test.") &&
        HAS_DEFAULT.test(withoutComments(file.text)),
    );

    const findings = [];
    for (const file of considered) {
      const text = withoutComments(file.text);
      if (LOOKS_AT_THE_OUTCOME.test(text)) continue;

      const names = [];
      for (const match of text.matchAll(DEFAULTED)) {
        names.push(match[1] ?? "data");
      }

      const empties = (name) =>
        new RegExp(`\\b${name}\\.length\\s*===\\s*0`).test(text);

      let claimed = names.some(empties);

      // The empty state may sit over an array built from the reads, provided
      // the file actually consumes them.
      if (!claimed) {
        // Twice, not once: the declaration itself carries the name, so a
        // second occurrence is the read being consumed somewhere below it.
        const consumed = names.some(
          (name) =>
            [...text.matchAll(new RegExp(`\\b${name}\\b`, "g"))].length > 1,
        );
        if (consumed) {
          for (const match of text.matchAll(BUILT_HERE)) {
            const built = match[1];
            if (names.includes(built)) continue;
            // Only a rendered test (`built.length === 0 ?` / `&&`) is an empty
            // state; a returned boolean claims nothing.
            if (
              new RegExp(`\\b${built}\\.length\\s*===\\s*0\\s*(\\?|&&)`).test(
                text,
              )
            ) {
              claimed = true;
              break;
            }
          }
        }
      }

      if (claimed) findings.push(file.path);
    }

    return { considered: considered.length, findings };
  },
};
