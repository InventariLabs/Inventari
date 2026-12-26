#!/usr/bin/env node
/**
 * sync-fluent-emoji.mjs — Fetch Fluent UI Emoji SVGs for the keyword map.
 *
 * A self-hosted subset makes the category avatar identical on every OS.
 *
 * Usage:
 *   node scripts/sync-fluent-emoji.mjs --sync   # download missing SVGs + regen manifest
 *   node scripts/sync-fluent-emoji.mjs --check  # CI guard: fail if any SVG is missing or the manifest differs
 *                                              from what --sync would write
 *
 * Source: microsoft/fluentui-emoji (MIT).
 *   https://github.com/microsoft/fluentui-emoji/tree/main/assets
 *
 * Output:
 *   frontend/public/emoji/<codepoint>.svg   ~3 KB each
 *   frontend/src/lib/fluent-emoji-manifest.ts   emoji -> '/emoji/<codepoint>.svg'
 *
 * The emoji are regex-parsed out of `frontend/src/lib/categoryEmoji.ts`
 * (`KEYWORD_EMOJI_MAP`, `VERTICAL_DEFAULT_EMOJI`, `LAST_RESORT_EMOJI`). One
 * missing from the manifest renders as the native font emoji (`<FluentEmoji>`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const keywordMapTs = join(repoRoot, "src", "lib", "categoryEmoji.ts");
const publicEmojiDir = join(repoRoot, "public", "emoji");
const manifestTs = join(repoRoot, "src", "lib", "fluent-emoji-manifest.ts");

const FLUENT_REPO = "microsoft/fluentui-emoji";
const FLUENT_BRANCH = "main";

// Upstream directories are named by CLDR name, not codepoint, so each emoji of
// the keyword map needs its name here. It is in the asset's `metadata.json`:
//   https://github.com/microsoft/fluentui-emoji/tree/main/assets/Egg
const EMOJI_TO_CLDR = {
  "🥚": "Egg",
  "🥩": "Cut of meat",
  "🥓": "Bacon",
  "🐖": "Pig",
  "🍗": "Poultry leg",
  "🐟": "Fish",
  "🦐": "Shrimp",
  "🍖": "Meat on bone",
  "🍲": "Pot of food",
  "🧃": "Beverage box",
  "🍨": "Ice cream",
  "🍞": "Bread",
  "🥐": "Croissant",
  "🍕": "Pizza",
  "🍝": "Spaghetti",
  "🍚": "Cooked rice",
  "🥪": "Sandwich",
  "🥗": "Green salad",
  "🍪": "Cookie",
  "🍰": "Shortcake",
  "🍬": "Candy",
  "🍫": "Chocolate bar",
  "🍯": "Honey pot",
  "☕": "Hot beverage",
  "🍵": "Teacup without handle",
  "🍷": "Wine glass",
  "🍺": "Beer mug",
  "💧": "Droplet",
  "🥛": "Glass of milk",
  "🧊": "Ice",
  "🥤": "Cup with straw",
  "🍿": "Popcorn",
  "🧂": "Salt",
  "🫒": "Olive",
  "🌾": "Sheaf of rice",
  "🧀": "Cheese wedge",
  "🧈": "Butter",
  "🥬": "Leafy green",
  "🍎": "Red apple",
  "🍌": "Banana",
  "🥕": "Carrot",
  "🍅": "Tomato",
  "🥔": "Potato",
  "🧅": "Onion",
  "🧄": "Garlic",
  "🌽": "Ear of corn",
  "🍄": "Mushroom",
  "🥑": "Avocado",
  "🍋": "Lemon",
  "🍇": "Grapes",
  "🍒": "Cherries",
  "🍓": "Strawberry",
  "💻": "Laptop",
  "🖥️": "Desktop computer",
  "📺": "Television",
  "📱": "Mobile phone",
  "⌨️": "Keyboard",
  "🖱️": "Computer mouse",
  "🖨️": "Printer",
  "📷": "Camera",
  "🔌": "Electric plug",
  "🔋": "Battery",
  "🔩": "Nut and bolt",
  "🧰": "Toolbox",
  "🔨": "Hammer",
  "🔧": "Wrench",
  "🪛": "Screwdriver",
  "🪚": "Carpentry saw",
  "🔪": "Kitchen knife",
  "🪜": "Ladder",
  "📦": "Package",
  "🍼": "Baby bottle",
  "🫙": "Jar",
  "🥫": "Canned food",
  "🛍️": "Shopping bags",
  "📚": "Books",
  "📓": "Notebook",
  "🖊️": "Pen",
  "✏️": "Pencil",
  "📄": "Page facing up",
  "📁": "File folder",
  "📎": "Paperclip",
  "💊": "Pill",
  "🩹": "Adhesive bandage",
  "🌡️": "Thermometer",
  "💉": "Syringe",
  "👕": "T-shirt",
  "👟": "Running shoe",
  "👓": "Glasses",
  "🧢": "Billed cap",
  "🧤": "Gloves",
  "🚗": "Automobile",
  "🚲": "Bicycle",
  "🚚": "Delivery truck",
  "🪴": "Potted plant",
  "🌷": "Tulip",
  "🌳": "Deciduous tree",
  "🌱": "Seedling",
  "🧪": "Test tube",
  "📁": "File folder",
};

// ── Argument parsing ──────────────────────────────────────────────────────
const args = new Set(process.argv.slice(2));
const mode = args.has("--check") ? "check" : "sync";

// ── 1. Collect emoji literals from the keyword-map TS file ────────────────
function collectEmojisFromTs() {
  const src = readFileSync(keywordMapTs, "utf8");
  // Only a single code point in quotes, so word keywords don't match.
  const emojiRe =
    /['"]([\p{Emoji_Presentation}\p{Extended_Pictographic}])['"]/gu;
  const set = new Set();
  for (const m of src.matchAll(emojiRe)) {
    set.add(m[1]);
  }
  return Array.from(set);
}

// ── 2. Reserved: was toCodepointHex; not used after CLDR-based mapping ────

// ── 3. Download a single SVG from the upstream repo ───────────────────────
async function fetchSvg(emoji) {
  const cldr = EMOJI_TO_CLDR[emoji];
  if (!cldr) {
    throw new Error(
      `No CLDR mapping for ${emoji}. Add it to EMOJI_TO_CLDR in sync-fluent-emoji.mjs.`,
    );
  }
  // Upstream layout: <cldr>/Color/<cldr_lowercase>_color.svg
  const slug = cldr.toLowerCase().replace(/\s+/g, "_");
  const url = `https://raw.githubusercontent.com/${FLUENT_REPO}/${FLUENT_BRANCH}/assets/${encodeURIComponent(cldr)}/Color/${slug}_color.svg`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

// ── 4. Write the manifest TS file ─────────────────────────────────────────
function manifestContent(emojis) {
  const entries = emojis
    .map((e) => {
      const cldr = EMOJI_TO_CLDR[e];
      if (!cldr) return null; // skip unmapped
      const slug = cldr.toLowerCase().replace(/\s+/g, "_");
      return `  ${JSON.stringify(e)}: ${JSON.stringify("/emoji/" + slug + "_color.svg")},`;
    })
    .filter((x) => x !== null);
  return (
    `// AUTO-GENERATED by scripts/sync-fluent-emoji.mjs — do not edit by hand.\n` +
    `// Re-run \`npm run sync:emoji\` after editing the keyword map.\n` +
    `// Glyphs not listed here fall back to native font emoji (see <FluentEmoji>).\n` +
    `\n` +
    `export const FluentEmojiManifest: Record<string, string> = {\n` +
    entries.join("\n") +
    `\n};\n`
  );
}

function writeManifest(emojis) {
  writeFileSync(manifestTs, manifestContent(emojis), "utf8");
}

/** The manifest's entry lines, so a drift can be named line by line. */
const entryLines = (text) =>
  text.split("\n").filter((line) => /^\s+"[^"]+":\s*"\/emoji\//.test(line));

// ── 5. Main flow ─────────────────────────────────────────────────────────
async function main() {
  if (!existsSync(keywordMapTs)) {
    console.error(`[sync-fluent-emoji] Cannot find ${keywordMapTs}`);
    process.exit(1);
  }
  const emojis = collectEmojisFromTs();
  console.log(
    `[sync-fluent-emoji] Found ${emojis.length} distinct emoji in keyword map.`,
  );

  if (mode === "check") {
    // CI guard: ensure every emoji has a local SVG.
    let missing = 0;
    for (const e of emojis) {
      const cldr = EMOJI_TO_CLDR[e];
      if (!cldr) {
        console.error(`  MISSING MAPPING: ${e} — no CLDR entry`);
        missing += 1;
        continue;
      }
      const slug = cldr.toLowerCase().replace(/\s+/g, "_");
      const path = join(publicEmojiDir, `${slug}_color.svg`);
      if (!existsSync(path)) {
        console.error(`  MISSING: ${e} -> ${path}`);
        missing += 1;
      }
    }
    if (missing > 0) {
      console.error(
        `[sync-fluent-emoji] ${missing} emoji SVG(s) missing. ` +
          `Run \`npm run sync:emoji\` to fetch them.`,
      );
      process.exit(1);
    }

    // The app reads the manifest: a deleted entry leaves every SVG in place
    // and renders a native emoji, so compare it with what --sync would write.
    const expected = manifestContent(emojis);
    const actual = existsSync(manifestTs) ? readFileSync(manifestTs, "utf8") : "";
    if (actual !== expected) {
      const have = new Set(entryLines(actual));
      const want = new Set(entryLines(expected));
      for (const line of want) {
        if (!have.has(line)) console.error(`  MANIFEST LACKS: ${line.trim()}`);
      }
      for (const line of have) {
        if (!want.has(line)) console.error(`  MANIFEST HAS EXTRA: ${line.trim()}`);
      }
      console.error(
        "[sync-fluent-emoji] the manifest differs from the keyword map. " +
          "Run `npm run sync:emoji` to regenerate it.",
      );
      process.exit(1);
    }
    console.log("[sync-fluent-emoji] All SVGs present, manifest in step. OK.");
    return;
  }

  // mode === 'sync'
  if (!existsSync(publicEmojiDir)) {
    mkdirSync(publicEmojiDir, { recursive: true });
  }
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  for (const e of emojis) {
    const cldr = EMOJI_TO_CLDR[e];
    if (!cldr) {
      failed += 1;
      console.error(
        `  FAILED: ${e} — no CLDR mapping. Add it to EMOJI_TO_CLDR.`,
      );
      continue;
    }
    const slug = cldr.toLowerCase().replace(/\s+/g, "_");
    const path = join(publicEmojiDir, `${slug}_color.svg`);
    if (existsSync(path)) {
      skipped += 1;
      continue;
    }
    try {
      const svg = await fetchSvg(e);
      writeFileSync(path, svg, "utf8");
      downloaded += 1;
      process.stdout.write(`  downloaded ${e} (${slug}_color.svg)\n`);
    } catch (err) {
      failed += 1;
      console.error(`  FAILED: ${e} (${slug}_color.svg) — ${err.message}`);
    }
  }
  writeManifest(emojis);
  console.log(
    `[sync-fluent-emoji] Done. downloaded=${downloaded} skipped=${skipped} failed=${failed}. ` +
      `Manifest written to ${manifestTs}.`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[sync-fluent-emoji] Unexpected error:", err);
  process.exit(1);
});
