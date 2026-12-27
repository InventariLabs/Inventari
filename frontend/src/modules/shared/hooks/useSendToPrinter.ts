import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { labelSizeFor, useSettingsStore } from "@/store/settingsStore";
import { usePrintAgents, useQueuePrintJob } from "./usePrintQueue";
import type { PrintAgent, PrintOptions, PrintTarget } from "../lib/printQueue";

/** Barcode and shelf labels with bars keep the wide standard label. */
const BARCODE_LABEL_SIZE = { width: 50, height: 24 } as const;

function printsBars(target: PrintTarget, options?: PrintOptions): boolean {
  if ("itemIds" in target || "lotIds" in target) return true;
  return "storageIds" in target && Boolean(options?.bars);
}

/**
 * The organization's printers, and queueing the labels for one of them.
 * `agents` is undefined while the list is loading and when it could not be
 * read.
 */
export function useSendToPrinter(
  target: PrintTarget | null,
  options?: PrintOptions,
  onSent?: () => void,
) {
  const { t } = useTranslation("labels");
  const agents = usePrintAgents().data;
  const queue = useQueuePrintJob();

  const send = async (agent: PrintAgent) => {
    if (!target) return;
    try {
      const state = useSettingsStore.getState();
      const size = printsBars(target, options)
        ? BARCODE_LABEL_SIZE
        : labelSizeFor(state, !options?.qrOnly);
      await queue.mutateAsync({
        target,
        agentId: agent.id,
        options: { width: size.width, height: size.height, ...options },
      });
      toast.success(
        agent.online
          ? t("printQueue.sent", { printer: agent.name })
          : t("printQueue.sentOffline", { printer: agent.name }),
      );
      onSent?.();
    } catch (error) {
      toast.error(extractApiError(error, t("printQueue.sendFailed")));
    }
  };

  return { agents, send, isPending: queue.isPending };
}
