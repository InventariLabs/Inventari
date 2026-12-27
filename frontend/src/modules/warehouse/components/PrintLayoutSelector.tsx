import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import {
  useDocumentProfile,
  useUpdateDocumentProfile,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import { useDocumentTemplates } from "@/modules/shared/hooks/useDocumentTemplates";
import type { DocumentTemplate } from "@/modules/shared/lib/templates";
import { useHasPermission } from "@/hooks/useHasPermission";
import { usePageSavePart } from "@/module-sdk";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";

function issuerIsEmpty(
  org: { tax_id?: string | null; address?: unknown } | undefined,
): boolean {
  if (!org) return false;
  const address = (org.address ?? {}) as { street?: string; city?: string };
  return !org.tax_id && !address.street && !address.city;
}

/**
 * Which layout a printout uses: automatic, a built-in family, or one of the
 * organization's own templates. A new organization starts on automatic: the
 * Polish PZ form where its country is Poland, the standard layout elsewhere.
 * Words and dates follow the language the printout is asked in.
 *
 * This choice is what makes a copied template print: the profile stores it as
 * ``default_template_id``, and the PDF endpoint renders that template's HTML
 * instead of the filesystem family.
 */
export function PrintLayoutSelector() {
  const { t } = useTranslation("warehouse");
  const { data: profile } = useDocumentProfile();
  const {
    data: templates = [],
    isError: templatesFailed,
    error: templatesError,
    refetch: refetchTemplates,
  } = useDocumentTemplates("warehouse");
  const updateMutation = useUpdateDocumentProfile();
  const { data: organization } = useOrganization();
  // Only an administrator can edit the issuer block, in Settings.
  const isAdmin = useHasPermission("admin:access");

  const stored =
    profile?.default_template_id ?? profile?.print_template ?? "auto";
  // Waits for the page's Save; `null` is "not touched".
  const [choice, setChoice] = useState<string | null>(null);
  const selected = choice ?? stored;

  const save = async () => {
    if (choice === null) return;
    await updateMutation.mutateAsync(
      choice === "auto" || choice === "standard" || choice === "pl_pz"
        ? { print_template: choice, default_template_id: null }
        : { default_template_id: choice },
    );
    setChoice(null);
  };
  usePageSavePart("printLayout", choice !== null && choice !== stored, save);

  return (
    <section className="space-y-4 md:space-y-6">
      <div>
        <h2 className="text-sm font-semibold text-on">
          {t("profile.printLayout")}
        </h2>
        <p className="text-xs text-on-muted mt-1">
          {t("profile.printLayoutHint")}
        </p>
      </div>
      <div className="space-y-1.5 max-w-md">
        <NativeSelect
          aria-label={t("profile.printLayout")}
          value={selected}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="auto">{t("profile.layoutAuto")}</option>
          <option value="standard">
            {t("profile.layoutStandard", "Standard layout")}
          </option>
          <option value="pl_pz">
            {t("profile.layoutPlPz", "PL PZ layout")}
          </option>
          {templates.map((tpl: DocumentTemplate) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
            </option>
          ))}
        </NativeSelect>
        {/* Without the organization's templates only the built-in layouts are
            listed, and a saved custom choice has no option to show. */}
        {templatesFailed && (
          <InlineQueryError
            error={templatesError}
            onRetry={() => void refetchTemplates()}
          />
        )}
        {/* This is the organization-wide fallback; a template written for a
            document's type (Templates screen) still wins for that type. */}
        <p className="text-xs text-on-muted">{t("profile.printLayoutScope")}</p>
        {selected === "auto" && (
          <p className="text-xs text-on-muted">{t("profile.layoutAutoRule")}</p>
        )}
        {/* The issuer block comes from the organization, not this profile;
            left empty it prints a letterhead with no address and no tax id. */}
        {issuerIsEmpty(organization) && (
          <p role="status" className="text-xs text-on-warning">
            {isAdmin ? (
              <>
                {t("profile.issuerEmpty")}{" "}
                <Link
                  to="/settings"
                  className="font-semibold text-on-primary hover:underline"
                >
                  {t("profile.issuerEmptyLink")}
                </Link>
              </>
            ) : (
              t("profile.issuerEmptyAskAdmin")
            )}
          </p>
        )}
      </div>
    </section>
  );
}
