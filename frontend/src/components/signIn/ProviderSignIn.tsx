import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { buttonVariants } from "@/components/ui/Button";
import { passwordsAreOff } from "@/hooks/useInitStatus";
import type { InitStatus } from "@/lib/api/auth";
import { cn } from "@/lib/utils";

interface ProviderSignInProps {
  status: InitStatus | undefined;
  /** Where in the app the person was going. */
  next?: string | null;
  /** The invitation they came with. */
  invite?: string | null;
}

/**
 * The way to the installation's sign-in provider, where it has one: a
 * navigation, not a request.
 */
export function ProviderSignIn({ status, next, invite }: ProviderSignInProps) {
  const { t } = useTranslation("auth");
  const provider = status?.sign_in_provider;
  if (!provider) return null;

  // With no password form on the page this is its one main action.
  const alone = passwordsAreOff(status);
  const query = new URLSearchParams();
  // The invitation decides where its bearer lands.
  if (invite) query.set("invite", invite);
  else if (next) query.set("next", next);
  const asked = query.toString();

  return (
    <div>
      {!alone && (
        <div className="my-5 flex items-center gap-3 text-xs text-on-muted">
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          {t("or")}
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>
      )}
      <a
        href={asked ? `${provider.start_url}?${asked}` : provider.start_url}
        className={cn(
          buttonVariants({
            variant: alone ? "primary" : "outline",
            size: "content",
          }),
          "min-h-control-lg w-full py-2 text-sm md:touch:text-base font-semibold tracking-tight",
        )}
      >
        <KeyRound size={16} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">
          {t("login.withProvider", { name: provider.name })}
        </span>
      </a>
    </div>
  );
}
