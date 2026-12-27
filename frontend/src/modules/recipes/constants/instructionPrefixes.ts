/**
 * Words that open a numbered step or a tip, in several languages.
 *
 * Deliberately not in the i18n catalogues: this is parser input, not UI copy.
 * Every list is always matched, whatever the interface language, since a Polish
 * user can hold a German recipe.
 */
const STEP_PREFIXES = [
  "Krok", // pl
  "Step", // en
  "Schritt", // de
  "Étape", // fr
  "Etape", // fr, unaccented as commonly typed
  "Paso", // es
] as const;

const TIP_PREFIXES = [
  "Porada", // pl
  "Wskazówka", // pl
  "Tip", // en
  "Hint", // en
  "Tipp", // de
  "Conseil", // fr
  "Astuce", // fr
  "Consejo", // es
] as const;

/** `Krok 3:` / `Schritt 3.`: a number, then a colon or a full stop. */
export const STEP_RE = new RegExp(
  `^(?:${STEP_PREFIXES.join("|")})\\s+(\\d+)\\s*[:.]\\s*(.*)$`,
  "i",
);

/** `Tip:` / `Conseil 2 :`: the number is optional, the separator is not. */
export const TIP_RE = new RegExp(
  `^(?:${TIP_PREFIXES.join("|")})\\s*\\d*\\s*[:.]\\s*(.*)$`,
  "i",
);
