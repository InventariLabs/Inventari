import { useEffect, useId, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useHasPermission } from "@/hooks/useHasPermission";
import { queryKeys } from "@/hooks/queries/keys";
import {
  PageSaveProvider,
  SettingsSaveBar,
  Textarea,
  usePageSavePart,
  useUnderPageSave,
} from "@/module-sdk";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { useUpdateModuleSettings } from "@/modules/settings/hooks/useModuleSettings";
import type {
  ModuleSettingsField,
  ModuleSettingsSchema,
} from "@/lib/api/modules";

const MASKED_VALUE = "**********";

interface ModuleSettingsFormProps {
  moduleName: string;
  schema: ModuleSettingsSchema;
  initialValues: Record<string, unknown>;
}

type FormState = Record<string, unknown>;

function cloneValue(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

/**
 * A list setting's payload: trimmed lines without blank ones. The editor keeps
 * a blank line while typing, so Enter can start the next value.
 */
function cleanList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : entry))
    .filter((entry) => entry !== "");
}

function applyDefaults(
  properties: Record<string, ModuleSettingsField>,
  prefix = "",
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(properties)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (field.type === "object" && field.properties) {
      Object.assign(out, applyDefaults(field.properties, path));
    } else if ("default" in field) {
      out[path] = cloneValue(field.default);
    }
  }
  return out;
}

/**
 * Form state is keyed by dotted path, while the API speaks the schema's nested
 * shape; these two translate. A literal `"jina.api_key"` key is refused with
 * 400 (`additionalProperties: false`).
 */
function readPath(source: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (acc, segment) =>
        acc && typeof acc === "object"
          ? (acc as Record<string, unknown>)[segment]
          : undefined,
      source,
    );
}

function toSchemaShape(flat: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(flat)) {
    const segments = path.split(".");
    let cursor = out;
    for (const segment of segments.slice(0, -1)) {
      if (typeof cursor[segment] !== "object" || cursor[segment] === null) {
        cursor[segment] = {};
      }
      cursor = cursor[segment] as Record<string, unknown>;
    }
    cursor[segments[segments.length - 1]] = value;
  }
  return out;
}

/**
 * The sentence for a number that is out of bounds, not whole, blank or
 * unreadable, or null.
 *
 * The form is `noValidate`, because the browser's own bubble answers in the
 * browser's language, not the app's.
 */
function rangeError(
  field: ModuleSettingsField,
  value: unknown,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  const isNumber = field.type === "integer" || field.type === "number";
  // A number field hands over "" for text the browser cannot read as a number
  // (`5-`, `1e`). A cleared nullable field never reaches this check: `FieldRow`
  // hands it over as null.
  if (isNumber && value === "") {
    return field.type === "integer"
      ? t("settings.moduleSettings.notWholeNumber")
      : t("settings.moduleSettings.notANumber");
  }
  if (!isNumber || typeof value !== "number" || Number.isNaN(value)) {
    return null;
  }
  if (field.type === "integer" && !Number.isInteger(value)) {
    return t("settings.moduleSettings.notWholeNumber");
  }
  const { minimum: min, maximum: max } = field;
  const below = min !== undefined && value < min;
  const above = max !== undefined && value > max;
  if (!below && !above) return null;
  if (min !== undefined && max !== undefined) {
    return t("settings.moduleSettings.outOfRangeBetween", { min, max });
  }
  return below
    ? t("settings.moduleSettings.outOfRangeMin", { min })
    : t("settings.moduleSettings.outOfRangeMax", { max });
}

function isMasked(value: unknown): boolean {
  return typeof value === "string" && value === MASKED_VALUE;
}

/**
 * A module's schema-driven settings form. On a page with one Save it hands its
 * edit to that page; on its own it brings the sticky save bar and the question
 * before leaving with an unsaved edit (UI_GUIDELINES §11.9).
 */
export function ModuleSettingsForm(props: ModuleSettingsFormProps) {
  const { t } = useTranslation("common");
  const underPageSave = useUnderPageSave();
  if (underPageSave) return <ModuleSettingsFields {...props} />;
  return (
    <PageSaveProvider>
      <ModuleSettingsFields {...props} />
      <SettingsSaveBar
        guardLabel={t("settings.moduleSettings.guardName")}
        successMessage={t("settings.moduleSettings.saved")}
        failureMessage={t("settings.moduleSettings.saveFailed")}
      />
    </PageSaveProvider>
  );
}

function ModuleSettingsFields({
  moduleName,
  schema,
  initialValues,
}: ModuleSettingsFormProps) {
  const { t } = useTranslation("common");
  // The endpoint that saves these is `get_current_admin_user`. The settings
  // shell is admin-gated already; the form repeats the rule so it cannot be
  // used without it.
  const canManageSettings = useHasPermission("admin:access");
  const enabledModules = useEnabledModulesOptional();
  const queryClient = useQueryClient();
  // The confirmation and the error report belong to the page Save, not to the
  // request.
  const mutation = useUpdateModuleSettings(moduleName, { quiet: true });
  const fields = useMemo(() => {
    const list: Array<{ path: string; field: ModuleSettingsField }> = [];
    function walk(props: Record<string, ModuleSettingsField>, prefix: string) {
      for (const [key, field] of Object.entries(props)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (field.type === "object" && field.properties) {
          walk(field.properties, path);
        } else if (
          field.requires_modules?.every((m) => enabledModules.includes(m)) ??
          true
        ) {
          // A setting about another module's concept is not offered where that
          // module is off: it would promise records the organization cannot
          // open.
          list.push({ path, field });
        }
      }
    }
    walk(schema.properties ?? {}, "");
    return list;
  }, [schema, enabledModules]);

  const flattenInitial = useMemo(() => {
    const flat: FormState = applyDefaults(schema.properties ?? {});
    for (const { path } of fields) {
      const stored = readPath(initialValues, path);
      if (stored !== undefined) flat[path] = stored;
    }
    return flat;
  }, [fields, schema, initialValues]);

  const [values, setValues] = useState<FormState>(flattenInitial);
  // What `values` is compared with to know an edit is waiting. Both change in
  // the same step when the stored settings do, so a refetch never reads as an
  // edit.
  const [baseline, setBaseline] = useState<FormState>(flattenInitial);
  const [secretEdited, setSecretEdited] = useState<Set<string>>(new Set());
  // Counts successful writes, to re-run the effect below after each. A save may
  // normalise the value to the one already stored; react-query then hands back
  // the same data, and the typed text would stay as an unsaved edit.
  const [savedWrites, setSavedWrites] = useState(0);

  useEffect(() => {
    setValues(flattenInitial);
    setBaseline(flattenInitial);
    setSecretEdited(new Set());
  }, [moduleName, flattenInitial, savedWrites]);

  function updateField(path: string, value: unknown, isSecret: boolean) {
    setValues((prev) => ({ ...prev, [path]: value }));
    if (isSecret) {
      setSecretEdited((prev) => {
        const next = new Set(prev);
        next.add(path);
        return next;
      });
    }
  }

  const isEdited = (path: string) =>
    secretEdited.has(path) ||
    JSON.stringify(values[path]) !== JSON.stringify(baseline[path]);

  /**
   * The edited settings only: the server keeps what a save leaves out, so an
   * untouched field never writes back what somebody else has changed since. It
   * replaces a group whole, so a group with one edit is sent whole.
   */
  function buildPayload(): FormState {
    const topKey = (path: string) => path.split(".")[0];
    const sent = new Set([
      ...(schema.required ?? []),
      ...fields.filter(({ path }) => isEdited(path)).map((f) => topKey(f.path)),
    ]);
    const payload: FormState = {};
    for (const { path, field } of fields) {
      if (!sent.has(topKey(path))) continue;
      const raw = values[path];
      const edited = secretEdited.has(path);
      if (edited && (raw === "" || raw === undefined || raw === null)) {
        continue;
      }
      if (isMasked(raw) && !edited) {
        continue;
      }
      payload[path] = field.type === "array" ? cleanList(raw) : raw;
    }
    return toSchemaShape(payload);
  }

  const hasOutOfRange = fields.some(
    ({ path, field }) => rangeError(field, values[path], t) !== null,
  );

  // Enter in a field must not reload the page; saving is the page Save's job.
  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
  }

  const dirty = fields.some(({ path }) => isEdited(path));
  usePageSavePart(`moduleSettings:${moduleName}`, dirty, async () => {
    if (hasOutOfRange) {
      throw new Error(t("settings.moduleSettings.outOfRangeSave"));
    }
    await mutation.mutateAsync(buildPayload());
    // Wait for the refetch: resetting before it lands would flash the replaced
    // value in the field.
    await queryClient.refetchQueries(
      { queryKey: queryKeys.modules.settings(moduleName) },
      { cancelRefetch: false },
    );
    // Show what was stored, even when it is what this form already had.
    setSavedWrites((count) => count + 1);
  });

  if (!canManageSettings) {
    return <ReadOnlyNotice module={moduleName} permission="admin:access" />;
  }

  if (fields.length === 0) {
    return (
      <EmptyState
        title={t("settings.moduleSettings.empty", "No configurable settings")}
        description={t(
          "settings.moduleSettings.emptyHint",
          "This module has no settings declared yet.",
        )}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {fields.map(({ path, field }) => (
        <FieldRow
          key={path}
          path={path}
          field={field}
          value={values[path]}
          onChange={(v) => updateField(path, v, field.format === "secret")}
        />
      ))}
    </form>
  );
}

interface FieldRowProps {
  path: string;
  field: ModuleSettingsField;
  value: unknown;
  onChange: (value: unknown) => void;
}

function FieldRow({ path, field, value, onChange }: FieldRowProps) {
  const { t } = useTranslation("common");
  // Keeps the description under the array editor attached to the field for a
  // screen reader.
  const descriptionId = useId();
  // The schema's i18n keys win; its literals are the fallback.
  const label =
    (field.title_key &&
      t(field.title_key, {
        defaultValue: field.title ?? prettifyPath(path),
      })) ||
    field.title ||
    prettifyPath(path);
  const description =
    (field.description_key &&
      t(field.description_key, { defaultValue: field.description })) ||
    field.description;
  const isSecret = field.format === "secret";

  if (field.type === "array") {
    // One value per line, kept as typed so Enter can start the next one; the
    // payload trims and drops empty lines on save.
    const lines = Array.isArray(value) ? value.map(String).join("\n") : "";
    return (
      <Card className="p-4">
        <Textarea
          label={label}
          data-testid={`field-${path}`}
          aria-describedby={description ? descriptionId : undefined}
          value={lines}
          onChange={(e) => onChange(e.target.value.split("\n"))}
        />
        {description && (
          <p id={descriptionId} className="mt-1 text-xs text-on-muted">
            {description}
          </p>
        )}
      </Card>
    );
  }

  if (field.enum) {
    return (
      <Card className="p-4">
        <NativeSelect
          label={label}
          description={description}
          data-testid={`field-${path}`}
          value={value === undefined || value === null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
        >
          {field.enum.map((option) => (
            <option key={String(option)} value={String(option)}>
              {String(option)}
            </option>
          ))}
        </NativeSelect>
      </Card>
    );
  }

  if (field.type === "boolean") {
    return (
      <Card className="p-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-on">{label}</p>
          {description && (
            <p className="text-xs text-on-muted mt-0.5">{description}</p>
          )}
        </div>
        {/* The label is the target and carries the 44px floor: a thumb that
            lands beside the bare 20px square would hit the card and do nothing.
            It also names the field. */}
        <label className="flex h-touch w-touch shrink-0 cursor-pointer items-center justify-center">
          <input
            data-testid={`field-${path}`}
            type="checkbox"
            className="h-6 w-6 md:h-5 md:w-5"
            checked={Boolean(value)}
            aria-label={label}
            onChange={(e) => onChange(e.target.checked)}
          />
        </label>
      </Card>
    );
  }

  if (isSecret) {
    // A stored secret comes back masked and cannot be shown, so the placeholder
    // says whether one is stored.
    const placeholder = isMasked(value)
      ? t("settings.moduleSettings.secretStored")
      : t("settings.moduleSettings.secretUnset");
    return (
      <Card className="p-4">
        <Input
          label={label}
          description={description}
          data-testid={`field-${path}`}
          type="password"
          autoComplete="new-password"
          placeholder={placeholder}
          value={typeof value === "string" && !isMasked(value) ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        />
      </Card>
    );
  }

  const inputType =
    field.type === "integer" || field.type === "number" ? "number" : "text";
  return (
    <Card className="p-4">
      <Input
        label={label}
        description={description}
        data-testid={`field-${path}`}
        type={inputType}
        min={field.minimum}
        max={field.maximum}
        error={rangeError(field, value, t) ?? undefined}
        value={value === undefined || value === null ? "" : String(value)}
        onChange={(e) => {
          if (inputType !== "number") {
            onChange(e.target.value);
          } else if (e.target.value === "") {
            // Clearing a nullable number means "none". Unreadable text (`5-`,
            // `1e`) arrives as the same "", and only `badInput` tells them
            // apart: it must be refused, not saved as "no limit".
            onChange(field.nullable && !e.target.validity.badInput ? null : "");
          } else {
            onChange(Number(e.target.value));
          }
        }}
      />
    </Card>
  );
}

function prettifyPath(path: string): string {
  const last = path.split(".").pop() ?? path;
  return last
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (s) => s.toUpperCase());
}
