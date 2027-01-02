import { useTranslation } from "react-i18next";
import { Toaster } from "sonner";
import { useToastPlacement } from "@/hooks/useToastPlacement";
import { SUCCESS_TOAST_DURATION_MS } from "@/lib/toastDefaults";

/** `--toast-bottom` is measured; until then, and with no bar, these hold. */
const PHONE_OFFSET = {
  top: 16,
  left: 16,
  right: 16,
  bottom:
    "max(var(--toast-bottom, calc(var(--mobile-nav-height) + env(safe-area-inset-bottom, 0px) + 8px)), calc(env(safe-area-inset-bottom, 0px) + 8px))",
};

/**
 * The one place toasts are configured, outside `main.tsx` so a test can read it
 * back. `closeButton`: a phone has no hover or focus to pause sonner's countdown.
 * Its label and the region's come from the catalogue (sonner's are English); the
 * close label goes in `toastOptions`, as sonner 2.0.7 ignores the `<Toaster>`
 * prop.
 *
 * On a phone the top of the screen is its title, so notifications stand at the
 * bottom (`useToastPlacement`); from `md` up they stay top right.
 */
export default function AppToaster() {
  const { t } = useTranslation("common");
  const { isPhone, dialogOpen } = useToastPlacement();
  const phonePosition = dialogOpen ? "top-center" : "bottom-center";

  return (
    <Toaster
      position={isPhone ? phonePosition : "top-right"}
      style={isPhone ? undefined : { top: 72 }}
      offset={isPhone ? PHONE_OFFSET : undefined}
      mobileOffset={isPhone ? PHONE_OFFSET : undefined}
      // Sonner injects its own font stack at runtime, so `!font-sans`.
      className="!font-sans"
      closeButton
      // An action with a long label drops under the message instead of
      // squeezing it into a narrow column.
      toastOptions={{
        closeButtonAriaLabel: t("a11y.closeToast"),
        classNames: {
          toast: "!flex-wrap",
          content: "!flex-[1_1_12rem]",
          // A refusal of several lines arrives with each on its own.
          title: "whitespace-pre-line",
        },
      }}
      containerAriaLabel={t("a11y.toastsRegion")}
      duration={SUCCESS_TOAST_DURATION_MS}
    />
  );
}
