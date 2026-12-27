import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "@/store/authStore";
import { loginFailureKey } from "@/lib/loginFailure";
import {
  demoSandboxFailure,
  type DemoSandboxFailure,
} from "@/lib/demoSandboxFailure";
import { organizationsApi } from "@/lib/api/organizations";
import { Mail, Lock, Inbox, KeyRound, LogOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import LoadingSpinner from "@/components/LoadingSpinner";
import { queryKeys } from "@/hooks/queries/keys";
import { passwordsAreOff, useInitStatus } from "@/hooks/useInitStatus";
import { ProviderSignIn } from "@/components/signIn/ProviderSignIn";
import { SignInRefusal } from "@/components/signIn/SignInRefusal";
import { DemoEntry, ACCOUNT_FORM_ID } from "@/components/demo/DemoEntry";
import { AuthLayout } from "./AuthLayout";
import { joinCodeFromPath, signInInvitationContext } from "./invitationContext";

/**
 * Where a session started on this page lands: the account's home, or for a
 * demo visitor meeting their organization for the first time the address they
 * asked for, the launcher when they asked for none.
 * Module scope, not a ref — signing in rebuilds the router once the modules
 * are registered, and the page that comes back is a new instance.
 */
let landing = "/";

/** Why the session before this one ended, when nobody signed out. */
function SignOutNotice() {
  const { t } = useTranslation("auth");
  const signOutReason = useAuthStore((state) => state.signOutReason);
  return (
    <>
      {/* The profile screen ends the session after a password change —
            the server has already refused every token minted before it — so
            the confirmation is said here, where the reader lands. */}
      {signOutReason === "passwordChanged" && (
        <div
          role="status"
          className="mb-4 md:mb-6 flex items-start gap-2.5 rounded-lg bg-blue-50 px-3 py-2.5 text-sm text-on-info"
        >
          <KeyRound size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>{t("login.passwordChanged")}</p>
        </div>
      )}
      {/* A session the server ended leaves the reader here unasked. */}
      {signOutReason === "sessionEnded" && (
        <div
          role="status"
          className="mb-4 md:mb-6 flex items-start gap-2.5 rounded-lg bg-blue-50 px-3 py-2.5 text-sm text-on-info"
        >
          <LogOut size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>{t("common:errors.sessionEndedRead")}</p>
        </div>
      )}
    </>
  );
}

export default function LoginPage() {
  const { t, i18n } = useTranslation("auth");
  const {
    data: initStatus,
    isLoading: isStatusLoading,
    failureCount: statusFailures,
  } = useInitStatus();
  // The link must name what /register actually offers: on an empty
  // installation it is the first-account bootstrap form ("Create new
  // account"), afterwards it is the access-request form. An approved
  // request creates an account with an organization of its own — never
  // a place in an existing one, which only an invitation admits (see
  // USER_GUIDE §1.1). Until the status answers, the request label
  // stays: initialized installations are the common case.
  const isUninitialized = initStatus?.is_initialized === false;
  // Set only on the public demo, where every message the instance would send
  // is caught in Mailpit beside it. The notice is the demo's own statement
  // that this address is not private and nothing leaves the stack.
  const demoInboxUrl = initStatus?.demo_inbox_url;
  const location = useLocation();
  // Sign-up and joining by invitation send the address just used along, so
  // the first sign-in does not ask for it again.
  const justRegistered = (location.state as { email?: unknown } | null)?.email;
  const [email, setEmail] = useState(
    typeof justRegistered === "string" ? justRegistered : "",
  );
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isOpeningDemo, setIsOpeningDemo] = useState(false);
  // On the demo the account form stays folded away until asked for.
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [demoFailure, setDemoFailure] = useState<DemoSandboxFailure | null>(
    null,
  );
  const { login, openDemoSandbox, isAuthenticated } = useAuthStore();
  const navigate = useNavigate();
  // Set by PrivateRoute: the address the reader was sent away from. Only an
  // in-app path is followed, never a scheme or protocol-relative address.
  const asked = (location.state as { from?: unknown } | null)?.from;
  const from =
    typeof asked === "string" && /^\/(?![/\\])/.test(asked) ? asked : null;
  // Registration hands the invitation along as the page to return to after
  // sign-in: show it here too, and keep its code on the way back to
  // registration, so nobody signs in or asks for access without it.
  const inviteCode = joinCodeFromPath(from);
  const invitation = useQuery({
    queryKey: queryKeys.organization.invitationPreview(inviteCode),
    queryFn: () => organizationsApi.checkInvitation(inviteCode ?? ""),
    enabled: Boolean(inviteCode),
    retry: false,
  }).data;
  const inviteContext = signInInvitationContext(t, invitation);

  // Chosen once per page instance: StrictMode replays the effect on the same
  // instance after the module-scope landing was already spent, and the replay
  // must not send the visitor somewhere else than the first run did.
  const chosenTarget = useRef<string | null>(null);
  useEffect(() => {
    if (isAuthenticated) {
      chosenTarget.current ??= landing !== "/" ? landing : (from ?? "/");
      landing = "/";
      navigate(chosenTarget.current, { replace: true });
    }
  }, [isAuthenticated, navigate, from]);

  const handleTryDemo = async () => {
    setIsOpeningDemo(true);
    setDemoFailure(null);
    landing = from ?? "/launcher";
    try {
      await openDemoSandbox();
    } catch (error: unknown) {
      landing = "/";
      setDemoFailure(demoSandboxFailure(error));
    } finally {
      setIsOpeningDemo(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      await login(email, password);
      // `t` is fixed to the language this render started in; signing in may
      // have switched the interface to the account's own.
      toast.success(i18n.t("loginSuccess", { ns: "auth" }));
      // The effect above takes the signed-in reader on, replacing this entry:
      // a push of its own here would leave the address in history twice.
    } catch (error: unknown) {
      toast.error(t(loginFailureKey(error)));
    } finally {
      setIsLoading(false);
    }
  };

  // Until the first answer the page cannot tell a demo, which folds the
  // account form away, from any other instance: painting the form first would
  // swap the card under a demo visitor. A failed or paused request is not
  // waited for — the form is the way in when nothing else can be learnt.
  const awaitingStatus = isStatusLoading && statusFailures === 0;
  const showAccountForm =
    !awaitingStatus && (!initStatus?.is_demo || accountFormOpen);

  const passwordsOff = passwordsAreOff(initStatus);

  return (
    <AuthLayout title={t("login.title", { defaultValue: "Welcome back" })}>
      <Card className="p-6 sm:p-8 border border-transparent shadow-lg">
        {initStatus?.is_demo && (
          <DemoEntry
            onTry={handleTryDemo}
            isOpening={isOpeningDemo}
            failure={demoFailure}
            accountFormOpen={accountFormOpen}
            onToggleAccountForm={() => setAccountFormOpen((open) => !open)}
          />
        )}
        <SignOutNotice />
        <SignInRefusal />
        {awaitingStatus && <LoadingSpinner />}
        {showAccountForm && (
          <div id={ACCOUNT_FORM_ID}>
            <div className="mb-5 md:mb-8 text-center sm:text-left">
              <h2 className="text-xl font-semibold text-on mb-3 leading-none">
                {t("login.title", { defaultValue: "Welcome back" })}
              </h2>
              {/* A demo takes no requests: there is no superuser to read one, the
              server refuses them, and the one-click sandbox above is the way
              in — so the page offers no door to a form that cannot answer. */}
              {!initStatus?.is_demo && !passwordsOff && (
                <p className="flex flex-wrap items-center justify-center gap-x-1 text-xs font-medium text-on-muted sm:justify-start">
                  {t("login.noAccount", { defaultValue: "No account yet?" })}
                  <Link
                    to={
                      inviteCode
                        ? `/register?invite=${encodeURIComponent(inviteCode)}`
                        : "/register"
                    }
                    className="inline-flex min-h-touch items-center md:min-h-0 text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 transition-colors underline decoration-2 underline-offset-4"
                  >
                    {inviteCode || isUninitialized
                      ? t("createAccount")
                      : t("login.registerLink", {
                          defaultValue: "Create one now",
                        })}
                  </Link>
                </p>
              )}
              {inviteContext && (
                <p className="text-sm text-on-secondary mt-3">
                  {inviteContext}
                </p>
              )}
            </div>

            {!passwordsOff && (
              <form
                onSubmit={handleSubmit}
                className="space-y-3.5 md:space-y-5"
              >
                <Input
                  id="email"
                  label={t("login.emailLabel", { defaultValue: "Email" })}
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  leftIcon={<Mail size={16} />}
                  className="h-control-lg font-semibold"
                />
                <Input
                  id="password"
                  label={t("login.passwordLabel", { defaultValue: "Password" })}
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  leftIcon={<Lock size={16} />}
                  className="h-control-lg font-semibold"
                />

                <div className="flex justify-end">
                  <Link
                    to="/forgot-password"
                    className="inline-flex min-h-touch items-center md:min-h-0 text-xs font-medium text-primary-700 hover:text-primary-800 dark:text-primary-500 dark:hover:text-primary-500 transition-colors underline decoration-2 underline-offset-4"
                  >
                    {t("login.forgotPassword", {
                      defaultValue: "Forgot password?",
                    })}
                  </Link>
                </div>

                <div className="pt-2">
                  <Button
                    size="content"
                    type="submit"
                    disabled={isLoading}
                    isLoading={isLoading}
                    className="w-full h-control-lg text-sm md:text-base shadow-md shadow-accent-600/10 font-semibold tracking-tight"
                  >
                    {t("login.submitButton", { defaultValue: "Log in" })}
                  </Button>
                </div>
              </form>
            )}
            <ProviderSignIn
              status={initStatus}
              next={from}
              invite={inviteCode}
            />
          </div>
        )}

        {demoInboxUrl && (
          <div className="mt-4 md:mt-6 flex items-start gap-2.5 rounded-lg bg-blue-50 px-3 py-2.5 text-xs text-on-info">
            <Inbox size={16} className="mt-px shrink-0" aria-hidden="true" />
            <p>
              {t("login.demoInboxNotice")}{" "}
              <a
                href={demoInboxUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline decoration-2 underline-offset-4"
              >
                {t("login.demoInboxLink")}
              </a>
            </p>
          </div>
        )}
      </Card>
    </AuthLayout>
  );
}
