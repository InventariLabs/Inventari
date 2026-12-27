import { useTranslation } from "react-i18next";
import { Toaster } from "sonner";
import { SUCCESS_TOAST_DURATION_MS } from "@/lib/toastDefaults";

/**
 * The one place toasts are configured, outside `main.tsx` so a test can read it
 * back. `closeButton`: a phone has no hover or focus to pause sonner's countdown.
 * Its label and the region's come from the catalogue (sonner's are English); the
 * close label goes in `toastOptions`, as sonner 2.0.7 ignores the `<Toaster>`
 * prop.
 */
export default function AppToaster() {
  const { t } = useTranslation("common");

  return (
    <Toaster
      position="top-right"
      style={{ top: 72 }}
      // Sonner injects its own font stack at runtime, so `!font-sans`.
      className="!font-sans"
      closeButton
      // An action with a long label drops under the message instead of
      // squeezing it into a narrow column.
      toastOptions={{
        closeButtonAriaLabel: t("a11y.closeToast"),
        classNames: { toast: "!flex-wrap", content: "!flex-[1_1_12rem]" },
      }}
      containerAriaLabel={t("a11y.toastsRegion")}
      duration={SUCCESS_TOAST_DURATION_MS}
    />
  );
}
