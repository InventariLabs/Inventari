import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { Checkbox } from "@/components/ui/Checkbox";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import {
  DiscardDraftDialog,
  useDiscardGuard,
  FIELD_LABEL_CLASS,
  MissingFieldsNote,
  RequiredStar,
} from "@/module-sdk";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import {
  useCreateTemplate,
  useUpdateTemplate,
  useTemplatePlaceholders,
} from "@/modules/shared/hooks/useDocumentTemplates";
import type {
  DocumentTemplate,
  DocumentTemplateCreate,
  DocumentTemplateUpdate,
  PlaceholderInfo,
  TemplateUrlSegment,
} from "@/modules/shared/lib/templates";
import { TEMPLATE_MODULE_NAME_BY_SEGMENT } from "@/modules/shared/lib/templates";
import { TemplatePreviewFrame } from "@/modules/shared/components/TemplatePreviewFrame";

interface TemplateEditorModalProps {
  /** URL path segment of the templates API (NOT the module directory name). */
  module: TemplateUrlSegment;
  template?: DocumentTemplate;
  documentTypes: { value: string; label: string }[];
  onClose: () => void;
  i18nNamespace?: string;
  /**
   * Each placeholder token's description key in `i18nNamespace`. Required:
   * the API describes symbols in English only, so an editor that left this
   * out answered a Polish reader in English — two of the three did.
   */
  placeholderDescriptions: readonly { key: string; descriptionKey: string }[];
  /** Module-relevant example for the Name field; a generic localized one when absent. */
  namePlaceholder?: string;
  /** HTML-validation message shown under the body field; a generic localized one when absent. */
  htmlInvalidMessage?: string;
  /**
   * Whether the module can actually serve a server-side render of the draft.
   * Whether the module has a preview endpoint; where it is absent the editor
   * must not offer the toggle — a control whose only possible outcome is the
   * same message a failed render gives, for a different reason, is worse
   * than none. Defaults to false.
   */
  previewSupported?: boolean;
}

/**
 * Basic HTML sanity check for the body field. The backend only sanitises, it
 * does not reject malformed markup, so a tag-balance check is the cheap guard
 * that keeps a half-written `<table>` from being saved as-is.
 */
export function hasBalancedHtml(html: string): boolean {
  const VOID_TAGS = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "source",
    "track",
    "wbr",
  ]);
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const isClosing = match[0].startsWith("</");
    const tag = match[1].toLowerCase();
    if (isClosing) {
      if (stack.pop() !== tag) return false;
    } else if (!VOID_TAGS.has(tag) && !match[2].trimEnd().endsWith("/")) {
      stack.push(tag);
    }
  }
  return stack.length === 0;
}

interface HtmlBodyFieldProps {
  module: TemplateUrlSegment;
  bodyHtml: string;
  onBodyChange: (html: string) => void;
  bodyError?: string;
  /** Whether the module can serve a preview at all. */
  previewSupported: boolean;
  showPreview: boolean;
  onTogglePreview: () => void;
}

/**
 * The HTML body with its optional preview. Lives outside the modal so the
 * modal stays under the complexity budget — and so the answer to "can this
 * editor show a preview" is one prop read, not a condition threaded through
 * the form.
 */
function HtmlBodyField({
  module,
  bodyHtml,
  onBodyChange,
  bodyError,
  previewSupported,
  showPreview,
  onTogglePreview,
}: HtmlBodyFieldProps) {
  const { t } = useTranslation("common");
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // Save sits in the footer and the sentence under a tall field: bring the
  // field's end, where the reason is written, into view.
  useEffect(() => {
    if (!bodyError) return;
    bodyRef.current?.focus({ preventScroll: true });
    bodyRef.current?.parentElement?.scrollIntoView?.({ block: "end" });
  }, [bodyError]);

  return (
    <>
      <div className="flex items-center justify-between mb-1">
        <p className={FIELD_LABEL_CLASS}>
          {t("templates.html_body", "HTML Body")}
          <RequiredStar />
        </p>
        {previewSupported && (
          <Button
            size="content"
            type="button"
            variant="link"
            onClick={onTogglePreview}
            className="px-0 text-xs text-on-primary gap-1 active:scale-100 min-h-touch md:min-h-0 min-w-touch md:min-w-0"
          >
            <Eye size={12} />
            {showPreview
              ? t("templates.hide_preview", "Hide preview")
              : t("templates.show_preview", "Show preview")}
          </Button>
        )}
      </div>
      {previewSupported && showPreview ? (
        <div className="border border-border rounded-lg bg-white p-4 min-h-[300px] max-h-[500px] overflow-auto">
          <TemplatePreviewFrame module={module} bodyHtml={bodyHtml} />
        </div>
      ) : (
        <Textarea
          ref={bodyRef}
          aria-label={t("templates.html_body", "HTML Body")}
          aria-required
          value={bodyHtml}
          onChange={(e) => onBodyChange(e.target.value)}
          error={bodyError}
          rows={16}
          className="w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-on font-mono resize-y dark:[color-scheme:dark]"
          placeholder="<html>..."
        />
      )}
    </>
  );
}

/**
 * The document type. A stored type the module does not offer gets an option
 * of its own: without one the select shows its first option as if that were
 * the template's type.
 */
function TypeField({
  documentTypes,
  template,
  value,
  onChange,
}: {
  documentTypes: TemplateEditorModalProps["documentTypes"];
  template: DocumentTemplate | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("common");
  const storedType = template?.document_type;
  const unknownType =
    storedType && !documentTypes.some((dt) => dt.value === storedType)
      ? storedType
      : null;
  return (
    <div>
      <NativeSelect
        label={t("templates.type", "Type")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {documentTypes.map((dt) => (
          <option key={dt.value} value={dt.value}>
            {dt.label}
          </option>
        ))}
        {unknownType && (
          <option value={unknownType}>{t("templates.typeUnknown")}</option>
        )}
      </NativeSelect>
    </div>
  );
}

/** Whether the editor holds anything the saved template (or an empty one) does not. */
function differsFromOpening(
  draft: {
    name: string;
    docType: string;
    bodyHtml: string;
    isDefault: boolean;
  },
  template: DocumentTemplate | undefined,
  firstType: string | undefined,
): boolean {
  return (
    draft.name !== (template?.name ?? "") ||
    draft.docType !== (template?.document_type ?? firstType ?? "DEFAULT") ||
    draft.bodyHtml !== (template?.body_html ?? "") ||
    draft.isDefault !== (template?.is_default ?? false)
  );
}

/** The labels of the required fields still empty, in the order given. */
function emptyRequired(fields: [value: string, label: string][]): string[] {
  return fields.filter(([value]) => !value.trim()).map(([, label]) => label);
}

export function TemplateEditorModal({
  module,
  template,
  documentTypes,
  onClose,
  i18nNamespace = "common",
  placeholderDescriptions,
  namePlaceholder,
  htmlInvalidMessage,
  previewSupported = false,
}: TemplateEditorModalProps) {
  const { t } = useTranslation(i18nNamespace);
  const {
    data: placeholders = [],
    isError: placeholdersFailed,
    error: placeholdersError,
    refetch: refetchPlaceholders,
  } = useTemplatePlaceholders(module);
  const createMutation = useCreateTemplate(module);
  const updateMutation = useUpdateTemplate(module);

  const [name, setName] = useState(template?.name ?? "");
  const [docType, setDocType] = useState<string>(
    template?.document_type ?? documentTypes[0]?.value ?? "DEFAULT",
  );
  const [bodyHtml, setBodyHtml] = useState(template?.body_html ?? "");
  const [isDefault, setIsDefault] = useState(template?.is_default ?? false);
  const [showPreview, setShowPreview] = useState(false);
  const [bodyError, setBodyError] = useState<string | undefined>(undefined);

  const isEdit = Boolean(template);
  const missingId = useId();
  const missing = emptyRequired([
    [name, t("common:templates.name", "Name")],
    [bodyHtml, t("common:templates.html_body", "HTML Body")],
  ]);
  // The HTML body is the work: Escape, a click outside, the close button and
  // Cancel ask before dropping what was typed. An edit opens filled in, so it
  // counts against the saved template, not against empty.
  const title = isEdit
    ? t("common:templates.edit", "Edit template")
    : t("common:templates.create", "Create template");
  const discard = useDiscardGuard(
    differsFromOpening(
      { name, docType, bodyHtml, isDefault },
      template,
      documentTypes[0]?.value,
    ),
    onClose,
    title,
  );
  const isPending = createMutation.isPending || updateMutation.isPending;

  const handleSubmit = () => {
    if (!name.trim() || !bodyHtml.trim()) return;
    // the body was saved without any check. Surface a basic tag-balance
    // problem at the field instead of silently persisting half-written HTML.
    if (!hasBalancedHtml(bodyHtml)) {
      setBodyError(htmlInvalidMessage ?? t("common:templates.htmlInvalid"));
      return;
    }
    setBodyError(undefined);

    // A layout that does not parse is a finding about the body, said under
    // it with the preview out of the way; anything else is a toast.
    const onError = (error: unknown) => {
      const message = extractApiError(error, t("common:errors.actionFailed"));
      if (extractApiErrorCode(error) === "TEMPLATE_NOT_SAVED_SYNTAX") {
        setShowPreview(false);
        setBodyError(message);
      } else {
        toast.error(message);
      }
    };

    if (isEdit && template) {
      const data: DocumentTemplateUpdate = {
        name,
        // Sent only when changed: a stored type outside the accepted ones
        // would refuse the whole save, a corrected name included.
        ...(docType === template.document_type
          ? {}
          : { document_type: docType }),
        body_html: bodyHtml,
        is_default: isDefault,
      };
      updateMutation.mutate(
        { templateId: template.id, data },
        { onSuccess: onClose, onError },
      );
    } else {
      const data: DocumentTemplateCreate = {
        name,
        module: TEMPLATE_MODULE_NAME_BY_SEGMENT[module],
        document_type: docType,
        body_html: bodyHtml,
        is_default: isDefault,
      };
      createMutation.mutate(data, { onSuccess: onClose, onError });
    }
  };

  const insertPlaceholder = (key: string) => {
    setBodyHtml((prev) => prev + key);
  };

  return (
    <Sheet
      open
      onClose={discard.requestClose}
      maxWidth="5xl"
      aria-labelledby="template-editor-title"
    >
      <>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h2
            id="template-editor-title"
            className="text-base md:text-lg font-semibold text-on"
          >
            {title}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={discard.requestClose}
            aria-label={t("common:actions.close")}
            className="shrink-0 rounded-full text-on-muted"
          >
            <X size={20} />
          </Button>
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-4">
          <div className="field-row grid grid-cols-1 md:grid-cols-3 gap-3">
            <div
              className={
                documentTypes.length > 1 ? "md:col-span-2" : "md:col-span-3"
              }
            >
              <Input
                label={t("common:templates.name", "Name")}
                aria-required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  namePlaceholder ?? t("common:templates.namePlaceholder")
                }
              />
            </div>
            {/* A required field with a single possible value is not a choice
 — hide it until a module actually has more than one
                document type. */}
            {documentTypes.length > 1 && (
              <TypeField
                documentTypes={documentTypes}
                template={template}
                value={docType}
                onChange={setDocType}
              />
            )}
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="is_default"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              label={t(
                "common:templates.set_default",
                "Set as default template",
              )}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_18rem] gap-4">
            <div className="min-w-0">
              <HtmlBodyField
                module={module}
                bodyHtml={bodyHtml}
                onBodyChange={(value) => {
                  setBodyHtml(value);
                  if (bodyError) setBodyError(undefined);
                }}
                bodyError={bodyError}
                previewSupported={previewSupported}
                showPreview={showPreview}
                onTogglePreview={() => setShowPreview(!showPreview)}
              />
            </div>

            <div className="min-w-0">
              <p className={`${FIELD_LABEL_CLASS} mb-1`}>
                {t("common:templates.placeholders", "Placeholders")}
              </p>
              <div className="border border-border rounded-lg bg-surface-raised p-2 max-h-[400px] overflow-auto space-y-1">
                {placeholdersFailed && (
                  <InlineQueryError
                    error={placeholdersError}
                    onRetry={() => void refetchPlaceholders()}
                  />
                )}
                {placeholders.map((p: PlaceholderInfo) => {
                  // One resolver, one reading: the tooltip and the line under
                  // the key are the same sentence, resolved once, so a tooltip
                  // and the text six lines below it answer in the reader's
                  // language.
                  const descriptionKey = placeholderDescriptions.find(
                    (d) => d.key === p.key,
                  )?.descriptionKey;
                  // A category custom field is described by the API as one
                  // English sentence; its label and categories arrive apart
                  // so the connective is the reader's language.
                  const description = descriptionKey
                    ? t(descriptionKey)
                    : p.custom_field_label
                      ? t("common:templates.customFieldOf", {
                          label: p.custom_field_label,
                          categories: (p.custom_field_categories ?? []).join(
                            ", ",
                          ),
                        })
                      : p.description;
                  return (
                    <Button
                      size="content"
                      key={p.key}
                      type="button"
                      variant="ghost"
                      className="w-full min-w-0 flex-col items-stretch whitespace-normal px-2 py-1.5 rounded text-xs justify-start hover:bg-primary-50 dark:hover:bg-primary-900/30 active:bg-primary-50 dark:active:bg-primary-900/30 group active:scale-100"
                      onClick={() => insertPlaceholder(p.key)}
                      title={description}
                    >
                      <code className="break-all text-on-primary font-mono text-xs">
                        {p.key}
                      </code>
                      <div className="break-words text-on-secondary text-[10px] mt-0.5">
                        {description}
                      </div>
                      {/* an example value and the empty-field marker
                        turn the list into usable truth for a template
                        author, not just a name dump. */}
                      {p.example ? (
                        <code className="break-words text-[10px] text-on-secondary mt-0.5">
                          {t("common:templates.example", "Example")}:{" "}
                          {p.example}
                        </code>
                      ) : null}
                      {p.possibly_empty ? (
                        <span className="text-[10px] text-amber-700 dark:text-amber-400 mt-0.5">
                          {t("common:templates.possiblyEmpty", "May be empty")}
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <SheetFooter>
          <MissingFieldsNote id={missingId} fields={missing} className="mb-2" />
          <SheetActions>
            <Button
              variant="outline"
              onClick={discard.requestClose}
              disabled={isPending}
            >
              {t("common:actions.cancel", "Cancel")}
            </Button>
            <Button
              onClick={handleSubmit}
              aria-describedby={missing.length > 0 ? missingId : undefined}
              disabled={missing.length > 0 || isPending}
            >
              {isPending
                ? t("common:form.saving", "Saving…")
                : isEdit
                  ? t("common:actions.save", "Save")
                  : t("common:templates.create", "Create template")}
            </Button>
          </SheetActions>
        </SheetFooter>
        <DiscardDraftDialog {...discard.dialogProps} />
      </>
    </Sheet>
  );
}
