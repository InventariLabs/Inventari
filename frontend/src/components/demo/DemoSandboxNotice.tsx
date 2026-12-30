import { Suspense, useState, type ReactNode } from "react";
import { lazyPart } from "@/lib/staleChunk";
import { useTranslation } from "react-i18next";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import LoadingSpinner from "@/components/LoadingSpinner";
import { useConfirm } from "@/hooks/useConfirm";
import { useInitStatus } from "@/hooks/useInitStatus";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { authApi } from "@/lib/api/auth";
import {
  demoSandboxFailure,
  type DemoSandboxFailure,
} from "@/lib/demoSandboxFailure";
import { useScanStore } from "@/store/scanStore";
import { DemoSandboxFailureText } from "./DemoSandboxFailureText";
import { DISCUSSIONS_URL } from "./links";

/** Lazy, so the sheet stays out of the entry chunk the bundle budget guards. */
const DemoLabelSheet = lazyPart(() =>
  import("./DemoLabelSheet").then((m) => ({ default: m.DemoLabelSheet })),
);

const DemoContactSheet = lazyPart(() =>
  import("./DemoContactSheet").then((m) => ({ default: m.DemoContactSheet })),
);

/** A link of the strip: it opens beside the demo, which stays as it was. */
function StripLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-6 items-center whitespace-nowrap font-medium underline decoration-2 underline-offset-4 md:min-h-0"
    >
      {children}
    </a>
  );
}

/**
 * The public demo's banner above every screen (focus mode too): what it is, how
 * long it lasts, where mail lands, phone scanning, the label sheet, a fresh copy,
 * and a contact window that opens only on press. Starting over does a full load
 * so nothing cached from the old organization survives; `startOver` clears the
 * disk storage.
 */
export function DemoSandboxNotice() {
  const { t, i18n } = useTranslation("auth");
  const { data: initStatus } = useInitStatus();
  const { confirm, confirmDialogProps } = useConfirm();
  const [isStarting, setIsStarting] = useState(false);
  const [failure, setFailure] = useState<DemoSandboxFailure | null>(null);
  const [labelSheet, setLabelSheet] = useState(false);
  const [contact, setContact] = useState(false);
  // On a phone the strip stays short; each extra line pushes the screen down.
  const isPhone = useMediaQuery("(max-width: 639px)");

  if (!initStatus?.is_demo) return null;

  const demoInboxUrl = initStatus.demo_inbox_url;

  const startOver = async () => {
    const confirmed = await confirm({
      title: t("demo.startOverTitle"),
      message: t("demo.startOverMessage"),
      confirmLabel: t("demo.startOverConfirm"),
    });
    if (!confirmed) return;
    setIsStarting(true);
    setFailure(null);
    try {
      await authApi.openDemoSandbox(true, i18n.language.substring(0, 2));
      // The reload skips the sign-out teardown, so clear the scanner's remembered
      // shelf here.
      useScanStore.getState().clear();
      window.location.assign("/launcher");
    } catch (error: unknown) {
      setFailure(demoSandboxFailure(error));
      setIsStarting(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-blue-50 px-3 py-1 text-xs text-on-info">
      <Sparkles size={14} className="shrink-0" aria-hidden="true" />
      <p role="status" className="min-w-0 grow basis-64">
        {failure ? (
          <DemoSandboxFailureText failure={failure} />
        ) : isPhone ? (
          <>
            {t("demo.noticeShort")} {t("demo.scanHint")}
          </>
        ) : (
          <>
            {t("demo.notice")} {t("demo.scanHint")}{" "}
            {demoInboxUrl && t("demo.inboxNotice")}
          </>
        )}
      </p>
      {demoInboxUrl && !failure && (
        <StripLink href={demoInboxUrl}>
          {isPhone ? t("demo.inboxLinkShort") : t("demo.inboxLink")}
        </StripLink>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setLabelSheet(true)}
        className="px-1.5 text-on-info underline decoration-2 underline-offset-4 sm:px-3"
      >
        {t("demo.labelSheet")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={startOver}
        isLoading={isStarting}
        disabled={isStarting}
        className="px-1.5 text-on-info underline decoration-2 underline-offset-4 sm:px-3"
      >
        {t("demo.startOver")}
      </Button>
      <Button
        variant="outline"
        size="contentSm"
        onClick={() => setContact(true)}
        className="min-h-control-sm whitespace-nowrap md:min-h-6"
      >
        {t("demo.writeToUs")}
      </Button>
      <StripLink href={DISCUSSIONS_URL}>{t("demo.discussionsLink")}</StripLink>
      {labelSheet && (
        <Suspense fallback={<LoadingSpinner fullScreen />}>
          <DemoLabelSheet onClose={() => setLabelSheet(false)} />
        </Suspense>
      )}
      {contact && (
        <Suspense fallback={<LoadingSpinner fullScreen />}>
          <DemoContactSheet onClose={() => setContact(false)} />
        </Suspense>
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
