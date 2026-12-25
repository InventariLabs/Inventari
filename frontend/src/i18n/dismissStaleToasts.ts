import { toast } from "sonner";
import i18n from "./config";

/**
 * Clears visible notifications when the interface language changes.
 *
 * A toast is a string composed once, so it cannot be shown again in the new
 * language. The reader may miss a dismissed one, but may not be able to read
 * one left in the language they moved away from.
 */
export function dismissToastsOnLanguageChange(): () => void {
  let shown = i18n.language;
  const clear = (language?: string) => {
    const current = language ?? i18n.language;
    // Loading the English fallback after a miss also raises `languageChanged`,
    // but the language on screen, and of the notification, is the same.
    if (current === shown) return;
    shown = current;
    toast.dismiss();
  };
  i18n.on("languageChanged", clear);
  return () => i18n.off("languageChanged", clear);
}
