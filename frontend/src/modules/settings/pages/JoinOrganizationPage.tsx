import { useEffect, useRef, useState } from "react";
import { logger } from "@/utils/logger";
import {
  useSearchParams,
  useParams,
  useNavigate,
  Navigate,
} from "react-router-dom";
import {
  useJoinOrganization,
  useInvitationCheck,
  useOrganization,
} from "@/modules/settings/hooks/useOrganization";
import { useAuthStore } from "@/store/authStore";
import { toast } from "sonner";
import {
  extractApiError,
  extractApiErrorCode,
  apiErrorStatus,
} from "@/lib/errors";
import { Loader2, Home, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AuthLayout } from "@/module-sdk";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";

/**
 * The card for a broken join link, one without its code or one invalid or
 * expired. It names who can send a fresh one and a way out: the sign-in form
 * when signed out, the app when signed in.
 */
function LinkProblemCard({
  description,
  next,
}: {
  description: string;
  next?: string;
}) {
  const { t } = useTranslation("common");
  const { t: tAuth } = useTranslation("auth");
  const navigate = useNavigate();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  return (
    <AuthLayout title={t("settings.organization.linkNotFound")}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg text-center">
        <XCircle size={48} className="mx-auto mb-4 text-on-muted" />
        <h2 className="text-xl font-semibold text-on mb-2">
          {t("settings.organization.linkNotFound")}
        </h2>
        <p className="text-on-secondary mb-4 md:mb-6">{description}</p>
        {next && <p className="text-sm text-on-muted mb-4 md:mb-6">{next}</p>}
        <Button
          type="button"
          onClick={() => navigate(isAuthenticated ? "/" : "/login")}
          className="w-full"
        >
          {isAuthenticated ? t("actions.close") : tAuth("reset.goToLogin")}
        </Button>
      </Card>
    </AuthLayout>
  );
}

/**
 * A live link opened while signed in as another account: the invitation was
 * written for a different address. The link is not called dead; the ways out
 * are back to the app or out of the session. Signing out leaves the reader on
 * this link, where they can register with the code.
 */
function WrongAccountCard() {
  const { t } = useTranslation("common");
  const { t: tAuth } = useTranslation("auth");
  const navigate = useNavigate();
  const signedIn = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  return (
    <AuthLayout title={t("settings.organization.linkOtherAddress")}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg text-center">
        <XCircle size={48} className="mx-auto mb-4 text-on-muted" />
        <h2 className="text-xl font-semibold text-on mb-2">
          {t("settings.organization.linkOtherAddress")}
        </h2>
        <p className="text-on-secondary mb-4 md:mb-6">
          {t("settings.organization.linkOtherAddressDesc", {
            email: signedIn?.email ?? "",
          })}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigate("/")}
          className="w-full mb-2"
        >
          {tAuth("privacy.backToApp")}
        </Button>
        <Button type="button" onClick={() => void logout()} className="w-full">
          {t("actions.logout")}
        </Button>
      </Card>
    </AuthLayout>
  );
}

function ErrorCard({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  return (
    <AuthLayout title={t("messages.error")}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg text-center">
        <div className="mx-auto w-16 h-16 bg-red-100 text-red-500 rounded-full flex items-center justify-center mb-4">
          <Home size={32} />
        </div>
        <h2 className="text-xl font-semibold text-on mb-2">
          {t("messages.error")}
        </h2>
        <p className="text-on-secondary mb-4 md:mb-6">{message}</p>
        {onRetry && (
          <Button
            type="button"
            variant="secondary"
            onClick={onRetry}
            className="w-full mb-2"
          >
            {t("actions.retry")}
          </Button>
        )}
        <Button
          type="button"
          onClick={() => navigate("/")}
          // The card is `max-w-md`, narrow enough for full width.
          className="w-full"
        >
          {t("actions.close")}
        </Button>
      </Card>
    </AuthLayout>
  );
}

function JoiningCard() {
  const { t } = useTranslation("common");
  return (
    <AuthLayout title={t("settings.organization.joining")}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg text-center">
        <Loader2 className="animate-spin w-12 h-12 text-primary-600 mx-auto mb-4" />
        <h2 className="text-xl font-semibold text-on">
          {t("settings.organization.joining", {
            defaultValue: "Joining organization...",
          })}
        </h2>
        <p className="text-on-secondary mt-2">{t("messages.loading")}</p>
      </Card>
    </AuthLayout>
  );
}

/**
 * The page a join link opens, as `/join?code=…` or, in older links,
 * `/join/QACFAKETOKEN123`.
 *
 * A dead link ends here with a message, never as a silent redirect to /login: a
 * visitor dropped there would sign up through /register and create an
 * organization of their own instead of joining the inviting one. A link without
 * any code says it is malformed, not expired.
 */
export default function JoinOrganizationPage() {
  const [searchParams] = useSearchParams();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuthStore();
  const { t } = useTranslation("common");

  const code = searchParams.get("code") ?? token ?? null;
  const [error, setError] = useState<string | null>(null);
  const [linkIsDead, setLinkIsDead] = useState(false);
  // The link is live but was written for another address than the account's.
  const [wrongAccount, setWrongAccount] = useState(false);
  // The request failed without a verdict on the link (outage, network), so the
  // reader may ask again.
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const { mutate: joinOrganization } = useJoinOrganization();

  // The join endpoint answers 200 with the organization also when the caller
  // was already in it, so "already in" is read by comparing with the
  // organization before the attempt. The attempt therefore waits until this
  // query settles.
  //
  // Only for a signed-in reader: a signed-out request would only cost a 401 and
  // a token refresh.
  const currentOrganization = useOrganization({
    enabled: !isAuthLoading && isAuthenticated,
  });
  const currentOrganizationSettled =
    currentOrganization.isSuccess || currentOrganization.isError;

  // A signed-out visitor has to register with the code first, so the code is
  // checked before they fill in a form that would refuse at submit.
  const invitationCheck = useInvitationCheck(
    code,
    !isAuthLoading && !isAuthenticated,
  );

  // One attempt per code: a code spent twice is answered "already a member" or,
  // refused, calls a working link invalid.
  //
  // A ref, because the effect below runs again after a join refreshes the
  // organization, and twice on mount under React.StrictMode, before any state
  // or the mutation's own flags have changed.
  const attemptedCode = useRef<string | null>(null);

  useEffect(() => {
    // The render below answers a link without its code.
    if (!code) {
      return;
    }

    if (isAuthLoading) return;

    if (!isAuthenticated || !currentOrganizationSettled) {
      return;
    }

    if (attemptedCode.current === code) {
      return;
    }
    attemptedCode.current = code;
    const organizationBefore = currentOrganization.data?.id;
    joinOrganization(code, {
      onSuccess: (organization) => {
        if (organizationBefore && organization.id === organizationBefore) {
          // Nothing was written and the code stays unspent, so announce no
          // arrival.
          toast.info(t("settings.organization.alreadyMember"));
          navigate("/");
          return;
        }
        toast.success(t("settings.organization.joinedSuccess"));
        setTimeout(() => {
          navigate("/");
          window.location.reload();
        }, 1000);
      },
      onError: (err: unknown) => {
        logger.error(err);
        // The join endpoint's 404 is a dead link: unknown, spent, withdrawn or
        // expired. A live link written for another address answers 409 and gets
        // its own card. Any other refusal keeps the API's own sentence.
        if (apiErrorStatus(err) === 404) {
          setLinkIsDead(true);
          return;
        }
        if (extractApiErrorCode(err) === "INVITATION_OTHER_ADDRESS") {
          setWrongAccount(true);
          return;
        }
        const status = apiErrorStatus(err);
        setCanRetry(status === null || status >= 500);
        setError(
          extractApiError(err, t("settings.organization.joinRequestFailed")),
        );
      },
    });
  }, [
    code,
    isAuthenticated,
    isAuthLoading,
    currentOrganizationSettled,
    currentOrganization.data?.id,
    navigate,
    joinOrganization,
    t,
    attempt,
  ]);

  const retryJoin = () => {
    attemptedCode.current = null;
    setError(null);
    setCanRetry(false);
    setAttempt((n) => n + 1);
  };

  if (!code) {
    return (
      <LinkProblemCard description={t("settings.organization.invalidLink")} />
    );
  }

  if (linkIsDead) {
    return (
      <LinkProblemCard
        description={t("settings.organization.linkNotFoundDesc")}
        next={t("settings.organization.linkNotFoundNext")}
      />
    );
  }

  if (wrongAccount && isAuthenticated) {
    return <WrongAccountCard />;
  }

  if (!isAuthenticated) {
    if (invitationCheck.isSuccess) {
      // Live link, no account: registration with the code attached, so the new
      // account lands in the inviting organization.
      return (
        <Navigate to={`/register?invite=${encodeURIComponent(code)}`} replace />
      );
    }
    if (invitationCheck.isError && !invitationCheck.data) {
      if (apiErrorStatus(invitationCheck.error) === 404) {
        return (
          <LinkProblemCard
            description={t("settings.organization.linkNotFoundDesc")}
            next={t("settings.organization.linkNotFoundNext")}
          />
        );
      }
      // The check itself failed: an outage, not a verdict on the link.
      return (
        <ErrorCard
          message={extractApiError(
            invitationCheck.error,
            t("settings.organization.joinRequestFailed"),
          )}
          onRetry={() => void invitationCheck.refetch()}
        />
      );
    }
  } else if (error) {
    return (
      <ErrorCard message={error} onRetry={canRetry ? retryJoin : undefined} />
    );
  }

  return <JoiningCard />;
}
