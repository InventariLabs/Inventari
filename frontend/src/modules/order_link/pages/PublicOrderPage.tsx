import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

// A page without an account: nothing here may reach the application.
import {
  apiErrorStatus,
  Button,
  Card,
  LoadingSpinner,
  resolveProfileThemeForMode,
} from "@/module-public-sdk";

import { DeadLink, UnknownLink } from "../components/public/DeadLink";
import { LivePage } from "../components/public/LivePage";
import { usePublicPage, useRefusalText } from "../hooks/usePublicOrder";

/** What a customer's private link opens; `../public.ts` declares it. */
export default function PublicOrderPage() {
  // The document is the application's shared index.html; this page asks
  // crawlers not to index it while it is open.
  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => {
      robots.remove();
    };
  }, []);

  const { t } = useTranslation("order_link");
  const token = useLocation().hash.slice(1);
  const page = usePublicPage(token);
  const refusal = useRefusalText();

  // The page is branded by the seller, not by the app's default palette: a
  // customer opening the link sees the seller's own primary colours like
  // everyone signed in to the app does.
  useEffect(() => {
    const theme = page.data?.seller.theme;
    if (!theme || Object.keys(theme).length === 0) return;
    const root = document.documentElement;
    let restore: (() => void) | undefined;
    const apply = () => {
      restore?.();
      const previous = Object.fromEntries(
        Object.keys(theme).map((name) => [
          name,
          root.style.getPropertyValue(name),
        ]),
      );
      Object.entries(
        resolveProfileThemeForMode(theme, root.classList.contains("dark")),
      ).forEach(([name, value]) => root.style.setProperty(name, value));
      restore = () => {
        Object.entries(previous).forEach(([name, value]) => {
          if (value === "") root.style.removeProperty(name);
          else root.style.setProperty(name, value);
        });
      };
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      restore?.();
    };
  }, [page.data?.seller.theme]);

  if (!token) return <UnknownLink />;
  if (page.isPending) return <LoadingSpinner fullScreen />;
  if (!page.data) {
    // Only "not found" is a verdict on the link; anything else may pass.
    if (apiErrorStatus(page.error) === 404) return <UnknownLink />;
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-4">
        <Card className="flex w-full max-w-md flex-col items-center gap-3 p-6 text-center">
          <p role="alert" className="m-0 text-sm text-on-secondary">
            {refusal(page.error)}
          </p>
          <Button onClick={() => void page.refetch()}>
            {t("common:actions.retry")}
          </Button>
        </Card>
      </div>
    );
  }
  const { status, seller, content } = page.data;
  if (status !== "live" || !content) {
    return <DeadLink token={token} status={status} seller={seller.name} />;
  }
  return (
    <LivePage key={token} token={token} seller={seller} content={content} />
  );
}
