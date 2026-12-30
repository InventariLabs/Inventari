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

/**
 * Titles of sections that are read beside a recipe, not cooked. Only titles
 * that hardly ever head a step belong here, so none about serving: a step taken
 * for a note loses its place in the count and its timer, a note taken for a
 * step costs one card.
 */
const NOTES_TITLES = [
  // en
  "Tip, Tips, Trick, Tricks, Hint, Hints, Note, Notes, Variation, Variations",
  "Variant, Variants, Substitution, Substitutions, Storage, Storing",
  "Storage tips, Tips for storage, Make ahead, Nutrition, Nutrition facts",
  "Cooking tips, Recipe notes, Recipe tips, Chef's note, Chef's notes",
  "Cook's note, Cook's notes, Chef's tip, Chef's tips, Storage instructions",
  // pl
  "Porada, Porady, Wskazówka, Wskazówki, Rada, Rady, Uwaga, Uwagi, Notatka",
  "Notatki, Wariant, Warianty, Zamiennik, Zamienniki, Przechowywanie, Trik",
  "Triki, Sposób przechowywania, Wartości odżywcze, Wartość odżywcza",
  // de
  "Tipp, Tipps, Hinweis, Hinweise, Notiz, Notizen, Anmerkung, Anmerkungen",
  "Variante, Varianten, Variation, Variationen, Aufbewahrung, Lagerung",
  "Haltbarkeit, Nährwerte, Tricks",
  // fr
  "Conseil, Conseils, Astuce, Astuces, Remarque, Remarques, Note, Notes",
  "Variante, Variantes, Conservation, Valeurs nutritionnelles",
  "Conseils de conservation",
  // es
  "Consejo, Consejos, Truco, Trucos, Nota, Notas, Variante, Variantes",
  "Variación, Variaciones, Almacenamiento, Conservación, Sustituciones",
  "Información nutricional, Valores nutricionales",
  // pt
  "Dica, Dicas, Truque, Truques, Nota, Notas, Observação, Observações",
  "Variação, Variações, Armazenamento, Conservação, Substituições",
  "Informação nutricional",
  // ru
  "Совет, Советы, Примечание, Примечания, Заметка, Заметки, Вариант, Варианты",
  "Хранение, Пищевая ценность",
];

/** Case, accents, and the marks around a title (a colon, an emoji) aside. */
function plainTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/’/g, "'")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
}

const NOTES_TITLE_SET = new Set(
  NOTES_TITLES.flatMap((line) => line.split(",")).map(plainTitle),
);

const TITLE_JOINER_RE =
  /\s*[&/,+]\s*|\s+(?:and|or|i|oraz|lub|und|oder|et|ou|y|o|e|и)\s+/u;

/** The whole title, or every part of a joined one ("Tips & variations"), names
 * notes; "Tip the dough out" does not. */
export function isNotesTitle(title: string): boolean {
  return plainTitle(title)
    .split(TITLE_JOINER_RE)
    .every((part) => NOTES_TITLE_SET.has(plainTitle(part)));
}
