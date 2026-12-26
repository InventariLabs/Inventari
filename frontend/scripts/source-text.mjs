/**
 * source-text.mjs
 *
 * Shared comment blanking for the gates that scan source as text.
 *
 * String literals are deliberately not blanked: that would blank `${…}` holes
 * too and silence a real call inside one. A gate needing to tell code from prose
 * needs a parser, as query-error-read does.
 */

/**
 * Replace comment contents with spaces, keeping newlines and columns.
 *
 * `onLiteral(start, end)` receives every string, template and regex literal,
 * delimiters included.
 *
 * `/*` or `//` inside a string is code. A template hole is code again. A regex
 * literal is one token, so its quotes open nothing: a slash opens one only in
 * expression position (after `( , = : [ ! & | ? { ;`, `=>`,
 * `return`/`typeof`/`case`/`void`/`delete`/`in`/`of`, or at the start), else it
 * divides. `}` is excluded because of JSX (`{a} / {b}`), and a regex not closed
 * on its line is read as a division.
 */
export function blankComments(text, onLiteral) {
  const chars = text.split("");
  const n = text.length;
  const blank = (i) => {
    if (chars[i] !== "\n") chars[i] = " ";
  };
  // Code, a string or a template. Each `${` hole is its own frame (`{ depth }`)
  // so a nested template resumes the outer one correctly.
  const stack = ["code"];
  const opened = []; // start of every string or template still open
  let i = 0;
  // The last code character that is not whitespace or comment, and whether
  // it ended a keyword that is followed by an expression.
  let prev = "";
  const REGEX_AFTER = "(,=:[!&|?{;";
  const regexAllowed = () => {
    if (prev === "" || prev === "=>") return true;
    if (REGEX_AFTER.includes(prev)) return true;
    return /(?:^|[^\w$.])(?:return|typeof|case|void|delete|in|of)\s*$/.test(
      text.slice(Math.max(0, i - 8), i),
    );
  };
  // End index (exclusive) of a regex literal opened at `start`, or -1.
  const regexEnd = (start) => {
    let j = start + 1;
    let inClass = false;
    while (j < n && text[j] !== "\n") {
      const ch = text[j];
      if (ch === "\\") j += 2;
      else if (ch === "[") ((inClass = true), j++);
      else if (ch === "]") ((inClass = false), j++);
      else if (ch === "/" && !inClass) {
        j++;
        while (j < n && /[a-z]/i.test(text[j])) j++;
        return j;
      } else j++;
    }
    return -1;
  };
  while (i < n) {
    const ctx = stack[stack.length - 1];
    const c = text[i];
    if (ctx === "'" || ctx === '"' || ctx === "tpl") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (ctx === "tpl") {
        if (c === "`") {
          stack.pop();
          onLiteral?.(opened.pop(), i + 1);
          prev = c;
        } else if (c === "$" && text[i + 1] === "{") {
          stack.push({ depth: 0 });
          i += 2;
          continue;
        }
      } else if (c === ctx) {
        stack.pop();
        onLiteral?.(opened.pop(), i + 1);
        prev = c;
      }
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      stack.push(c === "`" ? "tpl" : c);
      opened.push(i);
      i++;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") blank(i++);
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      blank(i++);
      blank(i++);
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) blank(i++);
      if (i < n) {
        blank(i++);
        blank(i++);
      }
      continue;
    }
    if (c === "/" && regexAllowed()) {
      const end = regexEnd(i);
      if (end > 0) {
        onLiteral?.(i, end);
        i = end;
        prev = ")"; // a literal is an operand: a slash after it divides
        continue;
      }
    }
    if (!/\s/.test(c)) prev = c === ">" && prev === "=" ? "=>" : c;
    if (typeof ctx === "object") {
      if (c === "{") ctx.depth++;
      else if (c === "}") {
        if (ctx.depth === 0) stack.pop();
        else ctx.depth--;
      }
    }
    i++;
  }
  return chars.join("");
}
