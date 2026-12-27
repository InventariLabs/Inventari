import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import axios from "axios";
import { useQueryClient } from "@tanstack/react-query";
import { PackageSearch, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryFailure } from "@/components/ui/QueryResult";
import { LanguageSelector } from "@/components/LanguageSelector";
import {
  CURRENCY_BY_COUNTRY,
  CURRENCY_CODES,
  currencyLabel,
} from "@/lib/currencies";
import { queryKeys } from "@/hooks/queries/keys";
import {
  COUNTRY_CODES,
  countryFromLocale,
  countryLabel,
  extractApiError,
  useDocumentTitle,
} from "@/module-sdk";
import { resolveModuleTarget, moduleRegistry } from "@/lib/moduleRegistry";
import { useMyModules } from "@/modules/settings/hooks/useModules";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { useAuthStore } from "@/store/authStore";
import type { Organization, ProductProfile, User } from "@/types";
import { useProfiles, useOnboardingSetup } from "../hooks/useOnboarding";
import {
  CountryPresetOffer,
  useCountryPresetOffer,
} from "../components/CountryPresetOffer";
import { ModuleChoiceStep } from "../components/ModuleChoiceStep";
import {
  OrganizationNameField,
  useOrganizationName,
} from "../components/OrganizationNameField";
import { FocusModuleStep } from "../components/FocusModuleStep";
import { ModeCards, CHOSEN_MODULE } from "../components/ModeCards";

// The neutral profile the one-module choice sits on.
const BASE_PROFILE = "clean_core";

/**
 * The country an interface language most likely belongs to. The currency is derived
 * from it, so the two cannot disagree: a Polish interface on an en-US browser gets
 * Poland and PLN.
 *
 * The currency is permanent for the organization, so the guess matters. The screen
 * carries the language selector because the first administrator may have been created
 * in a language they did not pick.
 */
const COUNTRY_BY_LANGUAGE: Record<string, string> = {
  pl: "PL",
  de: "DE",
  fr: "FR",
  es: "ES",
  "en-GB": "GB",
};

/** The typed table, read by a code that may be empty or unlisted. */
const currencyByCountry: Readonly<Record<string, string>> = CURRENCY_BY_COUNTRY;

/**
 * Country first: the language names it, or for a language missing from the table
 * (English, Portuguese) the browser's locale does. The currency follows the country, so
 * an English interface on a de-DE browser gets DE with EUR.
 */
function languageDefaults(language: string): {
  currency: string;
  country: string;
} {
  const country =
    COUNTRY_BY_LANGUAGE[language] ??
    COUNTRY_BY_LANGUAGE[language.split("-")[0]] ??
    countryFromLocale(navigator.language) ??
    "";
  return {
    country,
    currency: currencyByCountry[country] ?? "USD",
  };
}

function defaultCurrency(language: string): string {
  return languageDefaults(language).currency;
}

function defaultCountry(language: string): string {
  return languageDefaults(language).country;
}

/**
 * The currency and country selects. Each follows the language's guess until the reader
 * overrules that select. The country picks the tax rate and the partner rule documents
 * follow; "not set" stays an answer.
 */
function useLanguageDefaults(languageInUse: string) {
  const language = languageInUse || "en";
  const [currency, setCurrencyState] = useState(() =>
    defaultCurrency(language),
  );
  const [country, setCountryState] = useState(() => defaultCountry(language));
  const currencyChosen = useRef(false);
  const countryChosen = useRef(false);
  useEffect(() => {
    if (!currencyChosen.current) setCurrencyState(defaultCurrency(language));
    if (!countryChosen.current) setCountryState(defaultCountry(language));
  }, [language]);
  return {
    currency,
    country,
    setCurrency: (value: string) => {
      currencyChosen.current = true;
      setCurrencyState(value);
    },
    setCountry: (value: string) => {
      countryChosen.current = true;
      setCountryState(value);
    },
  };
}

/** What the current step still lacks before it can go on. */
function isIncomplete(
  step: "profile" | "modules" | "focus",
  nameBlank: boolean,
  focusModule: string | null,
): boolean {
  return nameBlank || (step === "focus" && !focusModule);
}

const STEP_COPY = {
  profile: { title: "profileSelectTitle", subtitle: "profileSelectSubtitle" },
  modules: { title: "moduleChoiceTitle", subtitle: "moduleChoiceSubtitle" },
  focus: { title: "focusChoiceTitle", subtitle: "focusChoiceSubtitle" },
} as const;

/**
 * The home of the module the organization just focused on, for a full page load. The
 * router is rebuilt when the enabled set changes, starting from the address the page
 * had at that moment: a client-side navigate would land on the new URL with this screen
 * still drawn.
 */
function focusHome(focusModule: string): string {
  const focused = moduleRegistry.getModule(focusModule);
  return focused ? resolveModuleTarget(focused) : "/";
}

/**
 * Why this screen has nothing to offer the reader, if it does not.
 *
 * "done": setup is finished (null counts as finished, as in OnboardingGuard) and a
 * submit would get a 409. Our own submit flips the flag too, hence `submitting`: the
 * screen's own way out must not be pre-empted.
 *
 * "not-admin": setting up is admin-only and would end in a 403. An unknown user (not
 * loaded yet) is let through, and the server decides.
 */
function whyClosed(
  org: Organization | undefined,
  user: User | null,
  submitting: boolean,
): "done" | "not-admin" | null {
  if (org && org.onboarding_completed !== false && !submitting) return "done";
  if (user && user.role !== "admin" && !user.is_superuser) return "not-admin";
  return null;
}

/**
 * The first choice. A failed profile list is said so: an empty one would leave the
 * one-module card looking like the whole offer.
 */
function ModeChoice({
  profiles,
  error,
  onRetry,
  selected,
  onSelect,
}: {
  profiles: ProductProfile[] | undefined;
  error: unknown;
  onRetry: () => void;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (error) return <QueryFailure error={error} onRetry={onRetry} />;
  return (
    <ModeCards
      profiles={profiles ?? []}
      selected={selected}
      onSelect={onSelect}
    />
  );
}

/** The account may not set this up, or the server just said so. */
function ForbiddenScreen({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useTranslation("onboarding");
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center bg-surface p-4 sm:p-8">
      <div className="max-w-md space-y-4 text-center">
        <ShieldAlert size={32} className="mx-auto text-amber-600" />
        <h1 className="text-xl font-semibold text-on">{t("forbiddenTitle")}</h1>
        <p className="text-sm text-on-secondary">{t("forbiddenBody")}</p>
        <Button variant="outline" onClick={onSignOut}>
          {t("signOut")}
        </Button>
      </div>
    </div>
  );
}

/**
 * What the screen cannot go on without: the profiles, and the modules already switched
 * on (the second step ticks from them, and setup takes its list as the whole answer).
 * Either failing fails the screen; it is not an empty list.
 */
function useSetupLookups() {
  const profilesQuery = useProfiles();
  const modulesQuery = useMyModules();
  const failed = profilesQuery.isError ? profilesQuery : modulesQuery;
  return {
    profiles: profilesQuery.data,
    isLoading: profilesQuery.isLoading,
    enabledModules: modulesQuery.data,
    lookupError: failed.isError ? failed.error : null,
    retryLookups: () => {
      if (profilesQuery.isError) void profilesQuery.refetch();
      if (modulesQuery.isError) void modulesQuery.refetch();
    },
  };
}

export default function OnboardingPage() {
  const { t, i18n } = useTranslation("onboarding");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);
  // This screen sits outside the shell, the only other listener of the API client's
  // "the session is over" signal. Once the store forgets the session, the route guard
  // redirects to the sign-in form.
  useEffect(() => {
    const onSessionEnded = () => void logout("sessionEnded");
    window.addEventListener("auth:logout", onSessionEnded);
    return () => window.removeEventListener("auth:logout", onSessionEnded);
  }, [logout]);
  const [selectedProfile, setSelectedProfile] = useState<string | null>(null);
  // The two steps: which kind of place this is, then what it starts with.
  const [step, setStep] = useState<"profile" | "modules" | "focus">("profile");
  const [focusModule, setFocusModule] = useState<string | null>(null);
  const [modules, setModules] = useState<string[]>([]);
  const { currency, setCurrency, country, setCountry } = useLanguageDefaults(
    i18n.language,
  );
  const [forbidden, setForbidden] = useState(false);

  const { data: org, isLoading: orgLoading } = useOrganization();
  const {
    name: nameShown,
    setName: setOrganizationName,
    answer: organizationName,
    blank: nameBlank,
  } = useOrganizationName(org?.name);
  const { profiles, isLoading, enabledModules, lookupError, retryLookups } =
    useSetupLookups();
  const { mutateAsync: setupProfileAsync, isPending } = useOnboardingSetup();
  // True from the first submit until it fails; see `whyClosed`.
  const settingUp = useRef(false);

  async function handleConfirm() {
    if (!selectedProfile) return;
    if (isModuleMode && !focusModule) return;
    settingUp.current = true;
    try {
      await setupProfileAsync({
        profileId: isModuleMode ? BASE_PROFILE : selectedProfile,
        focusModule: isModuleMode ? (focusModule ?? undefined) : undefined,
        currency,
        country: country || undefined,
        useCountryPreset: countryOffer.answer,
        organizationName,
        // Only a step the reader saw may answer: the untouched `[]` of a skipped one
        // would read as "everything unticked" and leave only the pinned modules.
        modules: step === "modules" ? modules : undefined,
      });
      // Await the refetch (invalidate does not block): OnboardingGuard must see
      // `onboarding_completed: true` before we navigate, or it sends the reader back
      // here.
      await queryClient.refetchQueries({
        queryKey: queryKeys.organization.detail,
      });
      toast.success(t("profileApplied"));
      if (isModuleMode && focusModule) {
        window.location.replace(focusHome(focusModule));
        return;
      }
      navigate("/", { replace: true });
    } catch (error) {
      settingUp.current = false;
      // A 403 is final for this account, so "please try again" would be wrong: say so
      // and offer the way out.
      if (axios.isAxiosError(error) && error.response?.status === 403) {
        setForbidden(true);
        return;
      }
      // An ended session carries its own sentence, and the sign-in form follows.
      toast.error(extractApiError(error, t("profileError")));
    }
  }

  const isModuleMode = selectedProfile === CHOSEN_MODULE;
  const activeProfile =
    (profiles ?? []).find((p) => p.id === selectedProfile) ?? null;
  const countryOffer = useCountryPresetOffer({
    country,
    step,
    modules,
    profile: activeProfile,
    isModuleMode,
  });

  // A mode that offers nothing has no second step, so a household starts without a
  // question about modules. A business gets the choice: no preset covers a document
  // ledger, IT equipment, a ski rental and livestock at once.
  const hasOffer =
    isModuleMode || (activeProfile?.suggested_modules ?? []).length > 0;

  function handleContinue() {
    if (isModuleMode) {
      setStep("focus");
      return;
    }
    if (!activeProfile) return;
    // The mode's own list is the starting tick. A module already switched on is ticked
    // too: setup takes the list as the whole answer, so an unticked box would switch it
    // off. In a fresh organization only the always-on modules run, and this step does
    // not offer them.
    const offered = new Set([
      ...activeProfile.default_modules,
      ...(activeProfile.suggested_modules ?? []),
    ]);
    const alreadyOn = (enabledModules ?? []).filter((name) =>
      offered.has(name),
    );
    setModules([...new Set([...activeProfile.default_modules, ...alreadyOn])]);
    setStep("modules");
  }

  const closed = whyClosed(org, user, settingUp.current);
  const shutOut = forbidden || closed === "not-admin";
  useDocumentTitle(shutOut ? t("forbiddenTitle") : t(STEP_COPY[step].title));
  if (closed === "done") return <Navigate to="/" replace />;

  if (shutOut) {
    return <ForbiddenScreen onSignOut={() => void logout()} />;
  }

  // The exits take the first row of the page's flow. Pinned to the viewport they would
  // lie over the module rows scrolling under them, with sign-out under a tap meant for
  // a row.
  return (
    <div className="min-h-dvh flex flex-col bg-surface">
      {/* The two ways off this screen, for a first run started on the wrong account
          or in the wrong language. */}
      <div className="flex items-center justify-end gap-1 px-4 pt-4 sm:px-8 sm:pt-8">
        <LanguageSelector align="right" />{" "}
        <Button
          className="min-h-touch md:min-h-0 min-w-touch md:min-w-0"
          variant="ghost"
          size="contentSm"
          onClick={() => void logout()}
        >
          {t("signOut")}
        </Button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-4 pt-4 sm:px-8 sm:pb-8 sm:pt-6">
        {/* Header */}
        <div className="mb-10 text-center max-w-md">
          <div className="flex items-center justify-center gap-2 mb-4">
            <PackageSearch size={32} className="text-primary-600" />
            <span className="text-xl font-semibold text-on tracking-tight">
              Inventari
            </span>
          </div>
          <h1 className="text-xl font-semibold text-on">
            {t(STEP_COPY[step].title)}
          </h1>
          <p className="text-sm text-on-secondary">
            {t(STEP_COPY[step].subtitle)}
          </p>
        </div>

        {/* Profile cards */}
        {step === "focus" ? (
          <FocusModuleStep selected={focusModule} onSelect={setFocusModule} />
        ) : step === "modules" && activeProfile ? (
          <ModuleChoiceStep
            profile={activeProfile}
            selected={modules}
            enabledModules={enabledModules}
            onChange={setModules}
          />
        ) : isLoading || orgLoading ? (
          <LoadingSpinner />
        ) : (
          <ModeChoice
            profiles={profiles}
            error={lookupError}
            onRetry={retryLookups}
            selected={selectedProfile}
            onSelect={setSelectedProfile}
          />
        )}

        <OrganizationNameField
          visible={step === "profile"}
          value={nameShown}
          onChange={setOrganizationName}
          blank={nameBlank}
        />

        <CountryPresetOffer country={country} offer={countryOffer} />

        <div className="mt-4 md:mt-6 w-full max-w-2xl space-y-4">
          {/* One column: a label beside each select squeezes both into a narrow
              strip and wraps the hint. The fields keep the form's width, so the
              action under them ends on the same edge. */}
          <div
            className={cn(
              "space-y-4",
              step !== "profile" && "hidden sm:invisible sm:block",
            )}
          >
            {/* The full currency list: the choice is permanent, so a short one would
                force a wrong answer. */}
            <NativeSelect
              wrapperClassName="w-full"
              id="onboarding-currency"
              label={t("currencyLabel")}
              description={t("currencyHint")}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code} — {currencyLabel(code, i18n.language)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              wrapperClassName="w-full"
              id="onboarding-country"
              label={t("countryLabel")}
              description={t("countryHint")}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            >
              <option value="">{t("countryNone")}</option>
              {COUNTRY_CODES.map((code) => (
                <option key={code} value={code}>
                  {code} — {countryLabel(code, i18n.language)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex w-full items-center gap-2 sm:justify-end">
            {step !== "profile" && (
              <Button
                variant="ghost"
                onClick={() => setStep("profile")}
                disabled={isPending}
              >
                {t("back")}
              </Button>
            )}
            <Button
              onClick={
                step === "profile" && hasOffer ? handleContinue : handleConfirm
              }
              disabled={
                !selectedProfile ||
                isPending ||
                isIncomplete(step, nameBlank, focusModule)
              }
              className="w-full min-w-[140px] sm:w-auto"
            >
              {isPending ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border border-white border-t-transparent" />
                  {t("profileApplying")}
                </span>
              ) : step === "profile" && hasOffer ? (
                t("continue")
              ) : (
                t("startWithProfile")
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
