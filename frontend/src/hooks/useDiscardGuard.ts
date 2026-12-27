import { useCallback, useState } from "react";
import { useAsksBeforeClosing } from "@/hooks/useAsksBeforeClosing";
import { useFormGuard } from "@/hooks/useFormGuard";

/**
 * The discard question of a sheet: Escape, close, backdrop and cancel all go
 * through `requestClose`, which closes a clean form and asks for a filled one;
 * render `DiscardDraftDialog` with `dialogProps`. A dirty sheet is also reported
 * to the shell navigation gate under the localized `label`, as the app header
 * stays clickable above the overlay.
 */
export function useDiscardGuard(
  isDirty: boolean,
  onClose: () => void,
  label: string,
) {
  useFormGuard(isDirty, label);
  useAsksBeforeClosing(isDirty);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const requestClose = useCallback(() => {
    if (isDirty) {
      setConfirmOpen(true);
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  const dialogProps = {
    open: confirmOpen,
    onConfirm: () => {
      setConfirmOpen(false);
      onClose();
    },
    onCancel: () => setConfirmOpen(false),
  };

  return { requestClose, dialogProps };
}
