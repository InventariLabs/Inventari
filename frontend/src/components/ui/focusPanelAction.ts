/**
 * Arrow Down past a list's last row moves the focus to what stands under the
 * rows: the button that adds, or the unit it waits for. False when nothing does.
 */
export function focusPanelAction(panel: HTMLElement | null): boolean {
  const action =
    panel?.querySelector<HTMLElement>(
      'button:not(:disabled):not([role="option"])',
    ) ?? panel?.querySelector<HTMLElement>("select:not(:disabled)");
  action?.focus();
  return !!action;
}
