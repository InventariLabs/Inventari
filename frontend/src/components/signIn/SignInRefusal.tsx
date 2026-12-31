import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { queryKeys } from "@/hooks/queries/keys";
import { authApi } from "@/lib/api/auth";
import { MICROSOFT_SIGN_IN_GUIDE_URL } from "@/lib/userGuide";

/**
 * Why the sign-in provider's flow came back without signing the person in.
 *
 * The address names a code; the sentence is the server's, so a crafted link
 * cannot put words of its own here. After a *trial* from the settings the reader
 * is the administrator, who can mend what the person signing in cannot.
 */
export function SignInRefusal({ trial = false }: { trial?: boolean }) {
  const { t, i18n } = useTranslation("auth");
  const code = useSearchParams()[0].get("signInError");
  const refusal = useQuery({
    queryKey: queryKeys.admin.signInRefusal(code, trial, i18n.language),
    queryFn: () => authApi.getSignInRefusal(code ?? "", trial),
    enabled: Boolean(code),
    staleTime: Infinity,
  });
  if (!code || refusal.isPending) return null;
  return (
    <div
      role="alert"
      className="mb-6 flex items-start gap-2.5 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-on-warning"
    >
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        <p>{refusal.data?.message ?? t("login.failed")}</p>
        {trial && code === "outside_email_claim_missing" && (
          <a
            href={MICROSOFT_SIGN_IN_GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline"
          >
            {t("common:settings.signIn.microsoftGuide")}
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}
