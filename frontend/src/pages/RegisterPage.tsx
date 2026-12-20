import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuthStore } from "@/store/authStore";
import { Mail, Lock, User, CheckCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { queryKeys } from "@/hooks/queries/keys";
import { useInitStatus } from "@/hooks/useInitStatus";
import { AuthLayout } from "./AuthLayout";
import { SignedInNotice } from "./SignedInNotice";
import { PasswordRules } from "./PasswordRules";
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
 * What the request-access confirmation says happens next. A link can only be
 * mailed when the approving administrator's organization has a mail server;
 * with no server, or with one only for some organizations, the administrator
 * passes the link on. The sentence has to say which case the visitor is in.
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
 * A link for somebody else's account, opened on a device where another
 * account is signed in: the new account is created and the screen then returns
 * to the session that was already there. Say whose session that is, and offer
 * the way out.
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
 * earlier email is refused here — before the form asks for a password it
 * could never save. A refusal of the pace or a failure of the server says
 * nothing about the link, and leaves the form.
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
              className="inline-flex min-h-11 items-center md:min-h-0 font-medium text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 underline decoration-2 underline-offset-4 transition-colors"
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
 * address that redeems the invitation, so signing in continues to it. Not for
 * a signed-in visitor, whom /login forwards at once — the account on screen
 * would join without having been asked.
 */
function joinAfterSignIn(
  signedIn: boolean,
  inviteCode: string | null,
): { from: string } | undefined {
  if (signedIn || !inviteCode) return undefined;
  return { from: `/join?code=${encodeURIComponent(inviteCode)}` };
}

/**
 * The invitation sentence, without a second pair of quotation marks around a
 * name that carries its own: the two closing ones would end up side by side.
 */
function quotedOnce(sentence: string, name: string): string {
  if (!/[„“”"«»]/.test(name)) return sentence;
  return sentence.replace(`„${name}”`, () => name);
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
 * one a person can act on, and otherwise the sentence for where the failure
 * came from — a 5xx is ours, never the reader's data.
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
  const showFullForm = showsPasswordForm(token, isFirstUser, inviteCode);
  // A link for somebody else's account is meant to be opened on a device
  // where nobody is signed in, but the person can be logged in as someone
  // else and still create the account the link names. Without a link the
  // screen has nothing to offer a signed-in visitor: the request form below
  // would be filled in for an account they already have.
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

  // What the link already knows about the person arriving through it: the
  // organization, inviter, role and address of an invitation; the address and
  // name given in the request an administrator approved. Shown and prefilled
  // so the form does not open as a blank stranger's.
  const invitation = useQuery({
    queryKey: queryKeys.admin.registerInvitation(inviteCode),
    queryFn: () => organizationsApi.checkInvitation(inviteCode ?? ""),
    enabled: Boolean(inviteCode),
    retry: false,
  }).data;
  const { approvedRequest, linkSpent } = useApprovedRequest(token);

  // The API names a built-in level by its key (`user`, `viewer`...) and a
  // custom role by the name its author gave it. Every other screen says
  // "Member" for `user`, so this one translates the key and leaves a custom
  // name as it was typed.
  const invitedRole = invitation?.role;
  const invitationVars = {
    organization: invitation?.organization_name,
    inviter: invitation?.inviter_name,
    role: invitedRole
      ? t(`common:settings.organization.memberRoles.${invitedRole}`, {
          defaultValue: invitedRole,
        })
      : undefined,
  };

  // Both lookups can answer after the visitor has started typing (a slow
  // connection, a cold API). Prefill only an empty field: an unconditional
  // set would replace what they typed, silently.
  useEffect(() => {
    if (invitation?.invited_email) {
      setEmail((current) => current || invitation.invited_email || "");
    }
  }, [invitation?.invited_email]);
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

  // Whoever has just chosen this password is the person at the keyboard, so
  // the account is signed in rather than put in front of a form asking for
  // the same address and password again. A refused sign-in (an account that
  // is not yet usable) falls back to that form, with the address filled in.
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
    // A link carries the address, so there is no field to check then.
    const problem = token ? null : emailFieldError(email);
    setEmailError(problem && t(problem));
    if (problem) return;
    setNameError(null);
    setIsLoading(true);

    // The same four rules the backend applies, said before the request
    // rather than after it — the field promised "min. 6 characters", which
    // is not a password the API would accept.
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
        await registerDirect(email, password, fullName || undefined);
        // The installation has an account now: the status is cached for good
        // (staleTime Infinity), so without this /login keeps offering the
        // first-account setup until a reload.
        await queryClient.invalidateQueries({
          queryKey: queryKeys.admin.initStatus,
        });
        toast.success(t("accountCreated"));
        await enter(email);
      } else if (inviteCode) {
        await registerDirect(
          email,
          password,
          fullName || undefined,
          inviteCode,
        );
        toast.success(
          t("common:settings.organization.joinedSuccess", {
            defaultValue: "Account created & joined organization!",
          }),
        );
        await enter(email);
      } else if (token) {
        await completeRegistration(token, password, fullName || undefined);
        toast.success(t("registrationCompleted"));
        await enter(approvedRequest?.email ?? email);
      } else {
        await requestRegistration(email, fullName || undefined);
        // No toast: the card that replaces this form is the confirmation,
        // and a toast repeating its headline is the same sentence twice.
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
      // The API's sentence names the actual refusal — an invitation that
      // does not cover this address, a server that could not cope. Throwing
      // it away told someone whose data was perfectly fine to "check your
      // data", and the real problem went unnamed.
      if (showFullForm) {
        // A 5xx carries nothing a person can act on, so the fallback is the
        // one that says the failure was ours — never "check your data" for a
        // request the reader's data had nothing to do with.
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
          <div className="mb-8 text-center sm:text-left">
            <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center mx-auto sm:mx-0 mb-4">
              <CheckCircle className="text-primary-600" size={24} />
            </div>
            {/* One sentence for what happened, one for what happens next.
                The card does not print the headline again underneath itself,
                and does not offer sign-in to somebody who has no account to sign
                in to — the approval mails a link instead. */}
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

  // The notice is the whole page for a signed-in visitor: with no link to
  // follow, a request form has nothing to offer an account that already
  // exists.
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
        <div className="mb-8 text-center sm:text-left">
          <h2 className="text-xl font-semibold text-on mb-3 leading-none">
            {getTitle()}
          </h2>
          <p className="flex flex-wrap items-center justify-center gap-x-1 text-xs font-medium text-on-muted sm:justify-start">
            {t("or")}
            <Link
              to="/login"
              state={afterSignIn}
              className="inline-flex min-h-11 items-center md:min-h-0 text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 transition-colors underline decoration-2 underline-offset-4"
            >
              {t("loginToExisting")}
            </Link>
          </p>
          {/* The requester must know what an approved request actually
              creates: an account with an organization of its own, not a
              place inside the one they were hoping to join. Only an
              invitation admits into an existing organization (USER_GUIDE
              §1.1). */}
          {invitation?.organization_name && (
            <p className="text-sm text-on-secondary mt-3">
              {quotedOnce(
                invitation.inviter_name
                  ? t("inviteContext", invitationVars)
                  : t("inviteContextNoInviter", invitationVars),
                invitation.organization_name,
              )}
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

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {!token && (
            <Input
              id="email"
              label={t("register.emailLabel")}
              type="email"
              autoComplete="email"
              required
              value={email}
              error={emailError ?? undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailError(null);
              }}
              placeholder="jan@example.com"
              leftIcon={<Mail size={16} />}
              className="h-12 font-semibold"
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
            className="h-12 font-semibold"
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
              className="h-12 font-semibold"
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
              className="h-12 font-semibold"
            />
          )}

          <div className="pt-2">
            <Button
              size="content"
              type="submit"
              disabled={isLoading}
              isLoading={isLoading}
              className="w-full h-12 text-base shadow-md shadow-accent-600/10 font-semibold tracking-tight"
            >
              {getButtonLabel()}
            </Button>
          </div>
        </form>
      </Card>
    </AuthLayout>
  );
}
