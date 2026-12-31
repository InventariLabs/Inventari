import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { HelpCircle, MapPin, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { resolveLang, type Language } from "@/i18n/languages";
import { cn } from "@/lib/utils";

/**
 * The parts of a page behind a public link: the token, the frame, and what is
 * shown where the link opens nothing. The page belongs to whoever the reader got
 * the link from; the application is named only in the line at the frame's foot.
 */

/** The header a page sends its token in; `PublicLinks.visitor` reads it. */
export const PUBLIC_LINK_HEADER = "X-Public-Link";

/**
 * The token from the address's fragment, which a browser never sends, so it is in
 * no access log. A page opened by one is kept out of search engines from its first
 * render, whatever it then shows.
 */
export function usePublicLinkToken(): string {
  // Set here because index.html is shared with the application.
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => {
      robots.remove();
    };
  }, []);
  return useLocation().hash.slice(1);
}

type Theme = Record<string, string> | null | undefined;

/**
 * The owner's primary colours, as the signed-in app shows them. A public page has no
 * theme toggle, so it takes the profile's light palette.
 */
function useOwnerColours(theme: Theme) {
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    const previous = Object.keys(theme).map(
      (name) => [name, root.style.getPropertyValue(name)] as const,
    );
    Object.entries(theme).forEach(([name, value]) => {
      root.style.setProperty(name, value);
    });
    return () => {
      previous.forEach(([name, value]) => {
        if (value === "") root.style.removeProperty(name);
        else root.style.setProperty(name, value);
      });
    };
  }, [theme]);
}

/** The languages inventari.app has besides English, which is at its root. */
const WEBSITE_LANGUAGES: readonly Language[] = ["pl", "de", "fr", "es", "pt"];

/** The same on every installation, so a visit says nothing about where it began. */
const WEBSITE_SOURCE = "utm_source=public-page";

function websiteUrl(language: string): string {
  const lang = resolveLang(language);
  const path = WEBSITE_LANGUAGES.includes(lang) ? `${lang}/` : "";
  return `https://inventari.app/${path}?${WEBSITE_SOURCE}`;
}

/** Names the application and links to its website; English in every language. */
export function PoweredByInventari() {
  const { t, i18n } = useTranslation("common");
  return (
    <p lang="en" className="m-0">
      {t("publicLink.poweredBy")}{" "}
      <a
        href={websiteUrl(i18n.language)}
        target="_blank"
        // `noreferrer`: the page's address holds the access token.
        rel="noopener noreferrer"
        className="inline-flex min-h-touch items-center text-on-secondary underline md:min-h-0"
      >
        Inventari
      </a>
    </p>
  );
}

/** The page of a working link: whose it is, what it is, and a line at its foot. */
export function PublicPageFrame({
  owner,
  title,
  heading = "owner",
  aside,
  footer,
  children,
}: {
  /**
   * What `public_page_owner` answers, or `visit.page_owner` with the logo and the
   * address too; each is shown where it is given.
   */
  owner: {
    name: string;
    theme?: Theme;
    logo_url?: string | null;
    address?: string | null;
  };
  /** The page's heading. */
  title: ReactNode;
  /**
   * Which of the two names is set large: whose page it is, or its title, where a
   * reader of a poster's QR code came for one thing the owner runs.
   */
  heading?: "owner" | "title";
  /** Beside the names in the header: how to reach the owner. */
  aside?: ReactNode;
  /** The page's own words, above the line that names Inventari. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  useOwnerColours(owner.theme);
  const titleLeads = heading === "title";

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-border bg-surface-card">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center gap-3">
              {owner.logo_url ? (
                // No alternative text: the name beside it says whose it is.
                <img
                  src={owner.logo_url}
                  alt=""
                  // ui-patterns: allow control-height — a picture of any width.
                  className="h-12 w-auto max-w-32 shrink-0 object-contain"
                />
              ) : null}
              <div className="min-w-0">
                <p
                  className={cn(
                    "m-0 break-words font-semibold",
                    titleLeads
                      ? "text-sm text-on-primary"
                      : "text-base md:text-lg text-on",
                  )}
                >
                  {owner.name}
                </p>
                <CardTitle
                  as="h1"
                  className={cn(
                    "break-words",
                    titleLeads
                      ? "text-xl max-md:text-lg"
                      : "text-sm font-normal text-on-secondary",
                  )}
                >
                  {title}
                </CardTitle>
              </div>
            </div>
            {owner.address ? (
              <p className="m-0 flex items-start gap-2 text-sm text-on-secondary">
                <MapPin size={16} aria-hidden className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{owner.address}</span>
              </p>
            ) : null}
          </div>
          {aside}
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
        {children}
        <footer className="flex flex-col gap-1 border-t border-border pt-3 text-xs text-on-muted">
          {footer}
          <PoweredByInventari />
        </footer>
      </div>
    </div>
  );
}

/** A public page that holds one message: a link that is over, or a refusal. */
export function PublicPageNotice({
  header,
  icon: Icon,
  title,
  body,
  children,
}: {
  /** Whose page it was, where that may be said. */
  header?: string;
  icon: LucideIcon;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      {header ? (
        <header className="border-b border-border bg-surface-card p-4">
          <p className="mx-auto my-0 w-full max-w-md text-base md:text-lg font-semibold text-on">
            {header}
          </p>
        </header>
      ) : null}
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="flex w-full max-w-md flex-col items-center gap-3 p-6 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-raised text-on-secondary">
            <Icon size={22} aria-hidden />
          </span>
          <CardTitle as="h1">{title}</CardTitle>
          <p className="m-0 text-sm text-on-secondary">{body}</p>
          {children}
        </Card>
      </div>
    </div>
  );
}

/** What every link that opens nothing shows: it does not say which reason it was. */
export function UnknownPublicLink() {
  const { t } = useTranslation("common");
  return (
    <PublicPageNotice
      icon={HelpCircle}
      title={t("publicLink.unknownTitle")}
      body={t("publicLink.unknownBody")}
    />
  );
}

/** A page that could not be read for a reason that may pass. */
export function PublicPageFailed({
  message,
  onRetry,
}: {
  message: ReactNode;
  onRetry: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface p-4">
      <Card className="flex w-full max-w-md flex-col items-center gap-3 p-6 text-center">
        <p role="alert" className="m-0 text-sm text-on-secondary">
          {message}
        </p>
        <Button onClick={onRetry}>{t("actions.retry")}</Button>
      </Card>
    </div>
  );
}
