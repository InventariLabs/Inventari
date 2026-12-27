import { type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PackageSearch } from "lucide-react";
import { LanguageSelector } from "@/components/LanguageSelector";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";

interface AuthLayoutProps {
  /** What the screen is for, in the language on screen — the tab's title. */
  title: string;
  /**
   * A page of text rather than a form: one column of a readable width, with no
   * brand panel beside it.
   */
  reading?: boolean;
  children: ReactNode;
}

/**
 * Shared layout for authentication pages: a brand panel on the left (hidden on
 * mobile, and at every width on a `reading` page), the form or text with the
 * LanguageSelector and footer on the right.
 */
export function AuthLayout({
  title,
  reading = false,
  children,
}: AuthLayoutProps) {
  const { t } = useTranslation("auth");
  useDocumentTitle(title);

  return (
    <div className="min-h-dvh flex bg-surface">
      {/* accent-800, not -600/-700, for contrast in dark mode: index.css
          remaps accent-700 to a bright green there (2.54:1 under the white
          heading), and accent-600 is at 3.77:1, too dim for the 20px
          tagline. accent-800 is the same in both themes: heading 7.7:1,
          tagline 7.3:1 light and 7.7:1 dark (accent-50 flips dark in dark
          mode, hence dark:text-white). */}
      <div
        className={cn(
          "hidden lg:w-1/2 bg-accent-800 relative overflow-hidden flex-col items-center justify-center p-12",
          !reading && "lg:flex",
        )}
      >
        <div className="absolute inset-0 opacity-20">
          <div className="absolute top-[-10%] left-[-10%] w-[60%] h-[60%] bg-surface-card rounded-full blur-[120px]" />
          <div className="absolute bottom-[-20%] right-[-10%] w-[70%] h-[70%] bg-accent-400 rounded-full blur-[100px]" />
        </div>

        <div className="relative z-10 text-center max-w-md animate-in fade-in zoom-in-95 duration-1000">
          <div className="w-24 h-24 bg-surface-card rounded-2xl flex items-center justify-center mx-auto mb-10 shadow-md rotate-3 group hover:rotate-0 transition-transform duration-500">
            <PackageSearch
              className="text-accent-600"
              size={48}
              strokeWidth={1.5}
            />
          </div>
          {/* A heading role, not an h1 tag: the mobile logo block below carries
              the page's one h1, and two tags read as a duplicate to a DOM
              scanner. At any width exactly one of the two is in the
              accessibility tree (tests/e2e/auth-heading.spec.ts). */}
          <p
            role="heading"
            aria-level={1}
            className="text-5xl font-semibold text-white mb-4 md:mb-6 tracking-tight"
          >
            Inventari
          </p>
          <p className="text-accent-50 dark:text-white text-xl leading-relaxed font-medium">
            {t("login.tagline", {
              defaultValue: "You know what you have. And where.",
            })}
          </p>
        </div>
      </div>

      {/* `min-w-0` lets the panel shrink to a phone screen: an unbreakable
          child such as a long e-mail address would otherwise widen the page
          past the viewport. The inner column breaks inside such a token only
          when it cannot fit. */}
      <div className="flex-1 min-w-0 flex items-center justify-center p-6 sm:p-8 relative">
        <div className="absolute top-6 right-6">
          <LanguageSelector align="right" />
        </div>

        <div
          className={cn(
            "w-full animate-in fade-in slide-in-from-bottom-4 duration-700 [overflow-wrap:anywhere]",
            reading ? "max-w-2xl" : "max-w-sm",
          )}
        >
          {/* The logo where no brand panel shows */}
          <div className={cn("text-center mb-12", !reading && "lg:hidden")}>
            <div className="w-20 h-20 bg-accent-600 rounded-3xl flex items-center justify-center mx-auto mb-4 shadow-md">
              <PackageSearch
                className="text-white"
                size={40}
                strokeWidth={1.5}
              />
            </div>
            {/* The page's one h1: below 1024px this block is the only brand on
                screen. */}
            <h1 className="text-lg font-semibold text-on">Inventari</h1>
          </div>

          {children}

          <footer className="mt-10 flex flex-col items-center gap-2">
            {/* Every screen a visitor without an account can reach says where
                to read what this installation keeps about them. */}
            <NavLink
              to="/privacy"
              className="inline-flex min-h-touch items-center md:min-h-0 text-xs font-medium text-on-muted hover:text-on underline decoration-2 underline-offset-4 transition-colors"
            >
              {t("privacy.link")}
            </NavLink>
            <p className="text-center text-[10px] font-medium uppercase tracking-[0.3em] text-on-muted">
              {t("brandEcosystem")}
            </p>
          </footer>
        </div>
      </div>
    </div>
  );
}
