import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuthStore } from "@/store/authStore";
import { Mail, Lock, User, CheckCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ProviderSignIn } from "@/components/signIn/ProviderSignIn";
import { queryKeys } from "@/hooks/queries/keys";
import { passwordsAreOff, useInitStatus } from "@/hooks/useInitStatus";
import { AuthLayout } from "./AuthLayout";
import { SignedInNotice } from "./SignedInNotice";
import { PasswordRules } from "./PasswordRules";
import { invitationContext } from "./invitationContext";
import { firstBrokenRule } from "@/lib/passwordPolicy";
import { emailFieldError } from "@/lib/email";
import {
  apiErrorStatus,
  extractApiError,
  extractFieldValidationError,
  refusesTheLink,
} from "@/lib/errors";
import { authApi } from "@/lib/api/auth";
import { organizationsApi } from "@/lib/api/organizations";

/**
 * What the request-access confirmation says happens next. A link is mailed only
 * when the approving administrator's organization has a mail server; otherwise
 * the administrator passes it on. Coverage can also be partial.
 */
function approvalFlowMessage(
  t: TFunction,
  coverage: "all" | "some" | "none" | undefined,
  email: string,
): string {
  if (coverage === "none") {
    return t("requestApprovalFlowNoMail", { email });
  }
  if (coverage === "some") {
    return t("requestApprovalFlowSomeMail", { email });
  }
  return t("requestApprovalFlow", { email });
}

/**
 * A link for somebody else's account, opened where another account is signed
 * in: the new account is created and the screen returns to the session already
 * there. Say whose session that is, and offer the way out.
 */
function OtherSessionNotice() {
  const { t } = useTranslation("auth");
  const [searchParams] = useSearchParams();
  const signedIn = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const arrivedByLink = searchParams.has("token") || searchParams.has("invite");
  if (!signedIn) return null;
  if (!arrivedByLink) return <SignedInNotice />;
  return (
    <div
      role="status"
      className="mt-3 flex flex-col items-start gap-2 rounded-lg border border-border bg-surface-raised p-3 text-sm text-on-secondary"
    >
      <p>{t("signedInElsewhere", { email: signedIn.email })}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void logout()}
      >
        {t("signOutFirst")}
      </Button>
    </div>
  );
}

/**
 * What the approval link already tells, and whether the link is spent.
 *
 * "New link" on an approved request replaces the token, so a link from the
 * earlier email is refused before the form asks for a password. A rate limit or
 * a server failure says nothing about the link, and leaves the form.
 */
function useApprovedRequest(token: string | null) {
  const query = useQuery({
    queryKey: queryKeys.admin.registerApprovedRequest(token),
    queryFn: () => authApi.getRegistrationLink(token ?? ""),
    enabled: Boolean(token),
    retry: false,
  });
  return {
    approvedRequest: query.data,
    linkSpent: query.isError && refusesTheLink(query.error),
  };
}

function SpentLinkCard() {
  const { t } = useTranslation("auth");
  return (
    <AuthLayout title={t("registrationLinkSpent.title")}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg">
        <div data-testid="registration-link-spent">
          <h2 className="text-xl font-semibold text-on mb-3 leading-none">
            {t("registrationLinkSpent.title")}
          </h2>
          <p className="text-sm text-on-secondary leading-relaxed">
            {t("registrationLinkSpent.body")}
          </p>
          <p className="mt-3 text-sm leading-relaxed">
            <Link
              to="/login"
              className="inline-flex min-h-touch items-center md:min-h-0 font-medium text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 underline decoration-2 underline-offset-4 transition-colors"
            >
              {t("registrationLinkSpent.next")}
            </Link>
          </p>
        </div>
      </Card>
    </AuthLayout>
  );
}

/** A signed-in visitor with no link to follow has nothing to fill in here. */
function onlyTheSession(
  signedIn: boolean,
  token: string | null,
  inviteCode: string | null,
): boolean {
  return signedIn && !token && !inviteCode;
}

/**
 * What the sign-in link carries for an invited person with an account: the
 * address that redeems the invitation. Not for a signed-in visitor, whom /login
 * forwards at once: the account on screen would join without having been asked.
 */
function joinAfterSignIn(
  signedIn: boolean,
  inviteCode: string | null,
): { from: string } | undefined {
  if (signedIn || !inviteCode) return undefined;
  return { from: `/join?code=${encodeURIComponent(inviteCode)}` };
}

/** Whether the form asks for a password: a link, or the first account. */
function showsPasswordForm(
  token: string | null,
  isFirstUser: boolean,
  inviteCode: string | null,
): boolean {
  return Boolean(token) || isFirstUser || Boolean(inviteCode);
}

/**
 * The sentence a failed creation gets: the server's own refusal when it has
 * one, otherwise one for where the failure came from. A 5xx is ours, never the
 * reader's data.
 */
function registrationFailure(
  error: unknown,
  serverFailure: string,
  otherFailure: string,
): string {
  const fallback =
    (apiErrorStatus(error) ?? 0) >= 500 ? serverFailure : otherFailure;
  return extractApiError(error, fallback);
}

export default function RegisterPage() {
  const { t } = useTranslation("auth");
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const inviteCode = searchParams.get("invite");

  const queryClient = useQueryClient();
  const { data: initStatus } = useInitStatus(!token);
  const signedIn = useAuthStore((state) => state.user);

  const isFirstUser = initStatus?.is_initialized === false;
  const passwordsOff = passwordsAreOff(initStatus);
  const showFullForm = showsPasswordForm(token, isFirstUser, inviteCode);
  // A link can be opened while signed in as someone else and still create the
  // account it names. Without a link the screen has nothing to offer a
  // signed-in visitor.
  const sessionOnly = onlyTheSession(Boolean(signedIn), token, inviteCode);
  const afterSignIn = joinAfterSignIn(Boolean(signedIn), inviteCode);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  // What the link already knows about the person: the organization, inviter,
  // role and address of an invitation, or the address and name of an approved
  // request. Shown and prefilled.
  const invitation = useQuery({
    queryKey: queryKeys.organization.invitationPreview(inviteCode),
    queryFn: () => organizationsApi.checkInvitation(inviteCode ?? ""),
    enabled: Boolean(inviteCode),
    retry: false,
  }).data;
  const { approvedRequest, linkSpent } = useApprovedRequest(token);

  const invitationSentence = invitationContext(t, invitation);
  const invitedEmail = invitation?.invited_email ?? null;

  // The API accepts only the address the invitation was written for, so fix the
  // field to it as soon as the link answers.
  useEffect(() => {
    if (!invitedEmail) return;
    setEmail(invitedEmail);
    setEmailError(null);
  }, [invitedEmail]);
  useEffect(() => {
    if (approvedRequest?.full_name) {
      setFullName((current) => current || approvedRequest.full_name || "");
    }
  }, [approvedRequest?.full_name]);

  const {
    requestRegistration,
    completeRegistration,
    register: registerDirect,
    login,
  } = useAuthStore();
  const navigate = useNavigate();

  // Whoever has just chosen this password is at the keyboard, so sign the
  // account in. A refused sign-in (an account not yet usable) falls back to the
  // login form, with the address filled in.
  const enter = async (address: string) => {
    try {
      await login(address, password);
      navigate("/");
    } catch {
      navigate("/login", { state: { email: address } });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailForAccount = invitedEmail ?? email;
    // A link carries the address, so there is no field to check then.
    const problem = token ? null : emailFieldError(emailForAccount, t);
    setEmailError(problem);
    if (problem) return;
    setNameError(null);
    setIsLoading(true);

    // The same rules the backend applies, said before the request.
    const broken = showFullForm ? firstBrokenRule(password) : null;
    if (broken) {
      toast.error(t(`passwordPolicy.errors.${broken}` as const));
      setIsLoading(false);
      return;
    }

    if (showFullForm && password !== confirmPassword) {
      toast.error(
        t("reset.passwordMismatch", {
          defaultValue: "Passwords don't match",
        }),
      );
      setIsLoading(false);
      return;
    }

    try {
      if (isFirstUser) {
        await registerDirect(emailForAccount, password, fullName || undefined);
        // The status is cached for good (staleTime Infinity), so without this
        // /login keeps offering the first-account setup until a reload.
        await queryClient.invalidateQueries({
          queryKey: queryKeys.admin.initStatus,
        });
        toast.success(t("accountCreated"));
        await enter(emailForAccount);
      } else if (inviteCode) {
        await registerDirect(
          emailForAccount,
          password,
          fullName || undefined,
          inviteCode,
        );
        toast.success(
          t("common:settings.organization.joinedSuccess", {
            defaultValue: "Account created & joined organization!",
          }),
        );
        await enter(emailForAccount);
      } else if (token) {
        await completeRegistration(token, password, fullName || undefined);
        toast.success(t("registrationCompleted"));
        await enter(approvedRequest?.email ?? emailForAccount);
      } else {
        await requestRegistration(emailForAccount, fullName || undefined);
        // No toast: the card that replaces this form is the confirmation.
        setIsSubmitted(true);
      }
    } catch (error) {
      // A refusal about one field is said under that field.
      const refusedName = extractFieldValidationError(error, "full_name");
      const refusedEmail = extractFieldValidationError(error, "email");
      if (refusedName || refusedEmail) {
        setNameError(refusedName);
        setEmailError(refusedEmail);
        return;
      }
      // The API's sentence names the actual refusal, such as an invitation that
      // does not cover this address.
      if (showFullForm) {
        // A 5xx carries nothing a person can act on, so the fallback says the
        // failure was ours, never "check your data".
        toast.error(
          registrationFailure(
            error,
            t("registrationServerError"),
            t("registrationFailed"),
          ),
        );
      } else {
        toast.error(extractApiError(error, t("requestFailed")));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const getTitle = () => {
    if (isFirstUser || inviteCode) return t("createAccount");
    if (token) return t("completeRegistration");
    return t("requestAccess");
  };

  const getButtonLabel = () => {
    if (isLoading) return t("creatingAccount");
    if (isFirstUser || inviteCode) return t("createAccount");
    if (token) return t("completeRegistration");
    return t("requestAccess");
  };

  if (isSubmitted && !token && !isFirstUser) {
    return (
      <AuthLayout title={t("requestSubmitted")}>
        <Card className="p-6 sm:p-8 border border-transparent shadow-lg">
          <div className="mb-5 md:mb-8 text-center sm:text-left">
            <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center mx-auto sm:mx-0 mb-4">
              <CheckCircle className="text-primary-600" size={24} />
            </div>
            {/* No sign-in offer: the requester has no account yet. */}
            <h2 className="text-xl font-semibold text-on mb-3 leading-none">
              {t("requestSubmitted")}
            </h2>
            <p className="text-sm text-on-secondary">
              {approvalFlowMessage(
                t,
                initStatus?.email_delivery_coverage,
                email,
              )}
            </p>
          </div>
        </Card>
      </AuthLayout>
    );
  }

  if (linkSpent) return <SpentLinkCard />;

  // An account without a password starts at the provider, on the sign-in screen.
  if (passwordsOff && !inviteCode) return <Navigate to="/login" replace />;

  // The notice is the whole page for a signed-in visitor with no link.
  if (sessionOnly) {
    return (
      <AuthLayout title={getTitle()}>
        <Card className="p-6 sm:p-8 border border-transparent shadow-lg">
          <SignedInNotice />
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={getTitle()}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg">
        <div className="mb-5 md:mb-8 text-center sm:text-left">
          <h2 className="text-xl font-semibold text-on mb-3 leading-none">
            {getTitle()}
          </h2>
          <p className="flex flex-wrap items-center justify-center gap-x-1 text-xs font-medium text-on-muted sm:justify-start">
            {t("or")}
            <Link
              to="/login"
              state={afterSignIn}
              className="inline-flex min-h-touch items-center md:min-h-0 text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 transition-colors underline decoration-2 underline-offset-4"
            >
              {t("loginToExisting")}
            </Link>
          </p>
          {/* An approved request creates an account with an organization of its
              own. Only an invitation admits into an existing one (USER_GUIDE
              §1.1). */}
          {invitationSentence && (
            <p className="text-sm text-on-secondary mt-3">
              {invitationSentence}
            </p>
          )}
          {approvedRequest && (
            <p className="text-sm text-on-secondary mt-3">
              {t("completeContext", { email: approvedRequest.email })}
            </p>
          )}
          <OtherSessionNotice />
          {!showFullForm && (
            <p className="text-sm text-on-secondary mt-3">
              {t("requestAccessWhatYouGet")}
            </p>
          )}
        </div>

        {!passwordsOff && (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="space-y-3.5 md:space-y-5"
          >
            {!token && (
              <Input
                id="email"
                label={t("register.emailLabel")}
                type="email"
                autoComplete="email"
                required
                value={email}
                readOnly={Boolean(invitedEmail)}
                description={
                  invitedEmail ? t("register.invitedEmailNote") : undefined
                }
                error={emailError ?? undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailError(null);
                }}
                placeholder="jan@example.com"
                leftIcon={<Mail size={16} />}
                className="h-control-lg font-semibold"
              />
            )}

            <Input
              id="fullName"
              label={t("register.nameLabel")}
              type="text"
              value={fullName}
              error={nameError ?? undefined}
              onChange={(e) => {
                setFullName(e.target.value);
                setNameError(null);
              }}
              placeholder={t("register.namePlaceholder")}
              leftIcon={<User size={16} />}
              className="h-control-lg font-semibold"
            />

            {showFullForm && (
              <Input
                id="password"
                label={t("register.passwordLabel")}
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                leftIcon={<Lock size={16} />}
                className="h-control-lg font-semibold"
              />
            )}

            {showFullForm && <PasswordRules value={password} />}

            {showFullForm && (
              <Input
                id="confirmPassword"
                label={t("reset.confirmPasswordLabel", {
                  defaultValue: "Confirm password",
                })}
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t("register.confirmPasswordPlaceholder", {
                  defaultValue: "Repeat your password",
                })}
                leftIcon={<Lock size={16} />}
                className="h-control-lg font-semibold"
              />
            )}

            <div className="pt-2">
              <Button
                size="content"
                type="submit"
                disabled={isLoading}
                isLoading={isLoading}
                className="w-full h-control-lg text-sm md:text-base shadow-md shadow-accent-600/10 font-semibold tracking-tight"
              >
                {getButtonLabel()}
              </Button>
            </div>
          </form>
        )}
        {inviteCode && (
          <ProviderSignIn status={initStatus} invite={inviteCode} />
        )}
      </Card>
    </AuthLayout>
  );
}
