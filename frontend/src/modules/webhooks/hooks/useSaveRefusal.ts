import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  extractApiError,
  extractApiErrorField,
  extractFieldValidationError,
} from "@/lib/errors";

/**
 * What the server said when it refused a webhook's save, e.g. the address it
 * rejected and the switch that would allow it: under the address field when it is
 * about the address, else for the form as a whole.
 */
export function useSaveRefusal() {
  const { t } = useTranslation(["webhooks", "common"]);
  const [saveError, setSaveError] = useState<{
    message: string;
    field: string | null;
  } | null>(null);
  const underUrl = saveError?.field === "url" ? saveError.message : null;
  const underForm = saveError && !underUrl ? saveError.message : null;
  const urlInputRef = useRef<HTMLInputElement>(null);

  // On a phone the URL field is scrolled out of view when Save is tapped, so a refusal
  // shown under it would go unseen: scroll to the field and focus it.
  useEffect(() => {
    if (saveError?.field !== "url") return;
    const input = urlInputRef.current;
    if (!input) return;
    input.scrollIntoView({ block: "center" });
    input.focus({ preventScroll: true });
  }, [saveError]);

  const record = (error: unknown) => {
    // The address is refused either by the request's shape (a 422 entry at `url`) or
    // by a rule that names its field; both belong under it.
    const badAddress = extractFieldValidationError(error, "url");
    setSaveError(
      badAddress
        ? { message: badAddress, field: "url" }
        : {
            message: extractApiError(error, t("common:messages.error"), {
              name: t("common:form.name"),
              secret: t("form.secret"),
            }),
            field: extractApiErrorField(error, "field"),
          },
    );
  };

  return {
    underUrl,
    underForm,
    urlInputRef,
    clear: () => setSaveError(null),
    record,
  };
}
