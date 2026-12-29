import { useState } from "react";
import { useTranslation } from "react-i18next";

import { QueryResult, usePageSavePart } from "@/module-sdk";

import type { Terms } from "../api/rentals";
import { useSetTerms, useTerms } from "../hooks/useRentals";
import { TermsEditor } from "./TermsEditor";
import { TermsText } from "./TermsText";

/** The company's own terms, printed on every rental agreement. */
export function TermsSection({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation("rentals");
  const terms = useTerms();
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface-card">
      <h2 className="m-0 border-b border-border px-4 py-3.5 text-sm md:text-base font-semibold">
        {t("terms.title")}
      </h2>
      <div className="flex flex-col gap-3 px-4 py-3">
        <p className="m-0 text-sm text-on-muted">{t("terms.help")}</p>
        <QueryResult query={terms}>
          {(saved) =>
            canWrite ? (
              <TermsForm saved={saved} />
            ) : (
              <TermsText html={saved.body} />
            )
          }
        </QueryResult>
      </div>
    </section>
  );
}

function TermsForm({ saved }: { saved: Terms }) {
  const { t } = useTranslation("rentals");
  const [draft, setDraft] = useState<string | null>(null);
  const save = useSetTerms();
  usePageSavePart(
    "rentals-terms",
    draft !== null && draft !== saved.body,
    async () => {
      await save.mutateAsync(draft ?? saved.body);
      setDraft(null);
    },
  );
  return (
    <>
      {saved.is_sample ? (
        <p className="m-0 text-sm text-on-warning">{t("terms.sample")}</p>
      ) : null}
      <TermsEditor
        label={t("terms.title")}
        initial={saved.body}
        onChange={setDraft}
      />
    </>
  );
}
