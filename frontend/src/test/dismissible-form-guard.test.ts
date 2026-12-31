// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

/**
 * A sheet or dialog that holds fields closes on Escape, on a tap beside it and
 * on its close button. Left as it is, each of those throws away whatever was
 * typed without a question — a role's permission set, a webhook with its secret
 * and events, a maintenance entry, minutes of work on a phone where a backdrop
 * tap is easy. `useDiscardGuard` is the answer: every way out goes through one
 * `requestClose`, which asks once the form differs from what it opened with.
 * The other honest answer is `dismissible={false}` on a sheet whose content
 * cannot be had again (the one-time key).
 *
 * This keeps the class from coming back in the areas that hold the long
 * forms: the settings screens, API keys, webhooks and equipment. A file that
 * renders a `Sheet` or `Dialog` with a field in it must call the guard, set
 * `dismissible={false}`, or carry a reasoned entry in ALLOWED_UNGUARDED.
 *
 * The scan is a heuristic and says so: it reads one file at a time, so a
 * sheet whose fields live in a child file is seen only through the guard calls
 * listed in GUARDED, which fail here if one of them stops calling it.
 */

const ROOTS = [
  "src/modules/settings",
  "src/modules/api_keys",
  "src/modules/webhooks",
  "src/modules/equipment",
];

const OVERLAY = /<(Sheet|Dialog)\b/;
const FIELD =
  /<(Input|Textarea|Select|NativeSelect|Checkbox|DateInput|NumberInput|SearchableCombobox|LocationCombobox|ChoiceGroup|RadioGroup|Switch|EmployeeAutocomplete|input|textarea|select)\b/;
// A call or a prop, not a mention: the evidence is read from code with
// comments and string contents blanked.
// `useRecordSheetForm` calls the guard for the form it holds.
const CALL = /\b(useDiscardGuard|useRecordSheetForm)\s*\(/;
const ANSWER = new RegExp(`${CALL.source}|\\bdismissible=\\{false\\}`);

function stripComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === "//") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (two === "/*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '"' || c === "'" || c === "`") {
      out += c;
      i++;
      while (i < text.length && text[i] !== c) {
        if (text[i] === "\\") i++;
        else if (text[i] === "\n" && c !== "`") break;
        i++;
      }
      if (text[i] === c) out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (full.endsWith(".tsx") && !full.includes(".test.")) {
      out.push(full);
    }
  }
  return out;
}

/** Files under `roots` that render a sheet or dialog with a field in it and neither guard it nor appear in `allowed`. */
function findUnguarded(
  roots: string[],
  base: string,
  allowed: Record<string, string>,
): string[] {
  const found: string[] = [];
  for (const root of roots) {
    for (const file of walk(join(base, root))) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (!OVERLAY.test(code) || !FIELD.test(code)) continue;
      if (ANSWER.test(code)) continue;
      const rel = relative(base, file).split(sep).join("/");
      if (allowed[rel]) continue;
      found.push(rel);
    }
  }
  return found;
}

/**
 * Overlays with fields that stay unguarded, each with the reason. The survey
 * of the areas above: every other sheet or dialog with a field in them asks.
 */
const ALLOWED_UNGUARDED: Record<string, string> = {
  "src/modules/equipment/components/BulkEditDialogs.tsx":
    "Short answers applied to a selection: a status or a place is one pick, issuing is a name and an optional return day, given again in a few taps.",
  "src/modules/equipment/components/ImportEquipmentModal.tsx":
    "A file and a column mapping preselected from its headers, with two switches; no text is typed, and the file is picked again in one step.",
  "src/modules/equipment/components/QuickAddLocationModal.tsx":
    "Its state lives in the dialog that opens it and survives closing, so a name typed here is still there on reopening; three short fields.",
};

/**
 * Overlays whose fields live in the file named, and which must keep calling
 * the guard. These are the forms the scan cannot be left to find on its own —
 * their fields sit in a child file, or the form is shared by several modules.
 */
const GUARDED = [
  "src/modules/settings/components/roles/RolePermissionsSheet.tsx",
  "src/modules/settings/components/roles/RolesPage.tsx",
  "src/modules/settings/components/ai/AiConnectionFormModal.tsx",
  "src/modules/api_keys/components/CreateApiKeyModal.tsx",
  "src/modules/webhooks/components/WebhookForm.tsx",
  "src/modules/equipment/components/MaintenanceLogModal.tsx",
  "src/modules/equipment/components/CheckoutModal.tsx",
  "src/modules/equipment/components/CheckinModal.tsx",
  "src/modules/equipment/components/BulkReturnModal.tsx",
  "src/modules/equipment/components/ModelEditModal.tsx",
  "src/modules/equipment/components/CreateCampaignModal.tsx",
  // Shared with other modules, opened from the equipment screens.
  "src/modules/inventory/components/CategoryFormModal.tsx",
  "src/modules/shared/components/TemplateEditorModal.tsx",
];

describe("a sheet or dialog with fields does not close over typed work", () => {
  it("every one in the settings, API key, webhook and equipment areas asks, cannot be dismissed, or carries a reason", () => {
    expect(
      findUnguarded(ROOTS, process.cwd(), ALLOWED_UNGUARDED),
      "A sheet or dialog with fields closes on Escape and a backdrop tap " +
        "without asking (dismissible-form-guard.test.ts). Route every exit " +
        "through `useDiscardGuard(isDirty, onClose, label).requestClose` and " +
        "render `DiscardDraftDialog`, or add it to ALLOWED_UNGUARDED with a " +
        "reason.",
    ).toEqual([]);
  });

  describe("the detector has teeth", () => {
    let base: string;
    beforeEach(() => {
      base = mkdtempSync(join(tmpdir(), "dismissible-guard-"));
      mkdirSync(join(base, "src/modules/settings"), { recursive: true });
    });
    afterEach(() => rmSync(base, { recursive: true, force: true }));

    const plant = (body: string) =>
      writeFileSync(join(base, "src/modules/settings/Probe.tsx"), body);
    const roots = ["src/modules/settings"];
    const probe = ["src/modules/settings/Probe.tsx"];

    it("finds a sheet with a field and no guard", () => {
      plant("export const P = () => <Sheet><Input /></Sheet>;");
      expect(findUnguarded(roots, base, {})).toEqual(probe);
    });

    it("finds a dialog with a field and no guard", () => {
      plant("export const P = () => <Dialog><textarea /></Dialog>;");
      expect(findUnguarded(roots, base, {})).toEqual(probe);
    });

    it("counts a call, not a mention in a comment or a string", () => {
      plant(
        'export const P = () => <Sheet><Input /></Sheet>; // useDiscardGuard(\nconst s = "dismissible={false}";',
      );
      expect(findUnguarded(roots, base, {})).toEqual(probe);
    });

    it("accepts a guarded sheet, an undismissable one and a reasoned entry", () => {
      plant(
        "export const P = () => { useDiscardGuard(false); return <Sheet><Input /></Sheet>; };",
      );
      expect(findUnguarded(roots, base, {})).toEqual([]);
      plant(
        "export const P = () => <Sheet dismissible={false}><Input /></Sheet>;",
      );
      expect(findUnguarded(roots, base, {})).toEqual([]);
      plant("export const P = () => <Sheet><Input /></Sheet>;");
      expect(findUnguarded(roots, base, { [probe[0]]: "reason" })).toEqual([]);
    });

    it("leaves a sheet without fields alone", () => {
      plant("export const P = () => <Sheet><p>Read only</p></Sheet>;");
      expect(findUnguarded(roots, base, {})).toEqual([]);
    });
  });

  it("the survey's entries all name files the scan still flags", () => {
    // A stale entry (a guarded or renamed form) would keep reading as an
    // exception the scan does not flag.
    const stale = Object.keys(ALLOWED_UNGUARDED).filter(
      (rel) =>
        findUnguarded([rel.replace(/\/[^/]+$/, "")], process.cwd(), {}).indexOf(
          rel,
        ) < 0,
    );
    expect(stale).toEqual([]);
  });

  it("the forms the scan cannot see through still call the guard", () => {
    for (const rel of GUARDED) {
      expect(
        CALL.test(
          stripComments(readFileSync(join(process.cwd(), rel), "utf8")),
        ),
        rel,
      ).toBe(true);
    }
  });
});
