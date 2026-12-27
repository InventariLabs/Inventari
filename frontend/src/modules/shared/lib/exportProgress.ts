import { useSyncExternalStore } from "react";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import type { ExportProgress } from "@/lib/api/items";

/**
 * The listener a screen hands to `itemsApi.exportXlsx`: it turns the notice
 * under `toastId` into "Preparing the export: N%" while a long sheet is written
 * in the background.
 */
export function showExportProgress(
  t: TFunction,
  toastId: string,
): (progress: ExportProgress) => void {
  return ({ percent }) => {
    toast.loading(t("common:actions.exportPreparing", { percent }), {
      id: toastId,
    });
  };
}

/** The exports being prepared, by the id of the notice each one reports to. */
const preparing = new Set<string>();
const watchers = new Set<() => void>();

function watch(onChange: () => void): () => void {
  watchers.add(onChange);
  return () => watchers.delete(onChange);
}

/**
 * Whether the export reporting to `toastId` is being prepared, for the button
 * that starts it.
 */
export function useExportPreparing(toastId: string): boolean {
  return useSyncExternalStore(watch, () => preparing.has(toastId));
}

/**
 * Runs `work`, a screen's export from the first notice to the download, unless
 * the export reporting to `toastId` is still being prepared: a second one would
 * cost the server a job of the same size. Held outside the screens, so leaving
 * one and coming back changes nothing.
 */
export async function onePreparedAtATime(
  toastId: string,
  work: () => Promise<void>,
): Promise<void> {
  if (preparing.has(toastId)) return;
  preparing.add(toastId);
  watchers.forEach((changed) => changed());
  try {
    await work();
  } finally {
    preparing.delete(toastId);
    watchers.forEach((changed) => changed());
  }
}
