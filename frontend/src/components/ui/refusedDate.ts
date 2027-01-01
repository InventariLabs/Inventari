/** Marks a date field's box while it holds text it refused. */
export const REFUSED_DATE = "data-date-refused";

/**
 * Whether a save by a click must wait: a date field in the topmost dialog, or on
 * the page with none open, holds refused text, so what it shows is not what would
 * be saved. That field takes the focus; it already says why.
 */
export function stoppedAtRefusedDate(): boolean {
  const dialogs = document.querySelectorAll(
    '[role="alertdialog"], [aria-modal="true"], [data-modal-dialog]',
  );
  const scope = dialogs[dialogs.length - 1] ?? document;
  const field = scope.querySelector<HTMLElement>(`[${REFUSED_DATE}]`);
  field?.focus();
  return field !== null;
}
