import { useState, type ComponentProps } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { PickListButton } from "@/modules/warehouse/components/picking/PickListButton";
import { DocumentActionButtons } from "@/modules/warehouse/components/DocumentActionButtons";
import { workingStatus } from "@/modules/warehouse/components/documentApprovalGate";
import { queryKeys } from "@/hooks/queries/keys";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useAuthStore } from "@/store/authStore";
import { extractApiError } from "@/lib/errors";
import {
  toDocumentView,
  useDocumentContributions,
} from "@/modules/warehouse/hooks/useDocumentContributions";
import { useDocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import { usePackingStepShown } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import {
  isPickedBeforePosting,
  mayCancelOwnEmptyReceipt,
  type WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * The buttons enabled modules add to a document's action row.
 *
 * Offered to a reader who may write documents, like the row's own actions.
 * One press at a time; when it resolves the document is read again, so what
 * the module changed — a field it filled, a hold it lifted — shows at once.
 * The module's own sentence says how it went, a refusal's included.
 */
export function ModuleDocumentActions({ doc }: { doc: WarehouseDocument }) {
  const { t } = useTranslation();
  const canWrite = useCanWrite("warehouse");
  const { actions } = useDocumentContributions();
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<string | null>(null);

  if (!canWrite) return null;
  const view = toDocumentView(doc);
  const offered = actions.filter(
    (action) => !action.isAvailable || action.isAvailable(view),
  );

  return (
    <>
      {offered.map((action) => {
        const id = `${action.moduleName}:${action.key}`;
        const Icon = action.icon;
        const press = async () => {
          setRunning(id);
          try {
            const outcome = await action.run(view);
            if (outcome) toast.success(t(outcome));
            await queryClient.invalidateQueries({
              queryKey: queryKeys.documents.detail(doc.id),
            });
          } catch (error: unknown) {
            toast.error(extractApiError(error, t("common:errors.generic")));
          } finally {
            setRunning(null);
          }
        };
        return (
          <Button
            key={id}
            variant="outline"
            size="sm"
            leftIcon={Icon ? <Icon size={14} /> : undefined}
            onClick={() => void press()}
            disabled={running !== null}
          >
            {t(action.label)}
          </Button>
        );
      })}
    </>
  );
}

type HeaderActionsProps = Omit<
  ComponentProps<typeof DocumentActionButtons>,
  | "isDraft"
  | "isConfirmed"
  | "docStatus"
  | "docType"
  | "canStartPicking"
  | "canStartReceiving"
> & { doc: WarehouseDocument };

/**
 * Whether the picking scan of a dispatch has ended and its Pack step stands on
 * the page: packing and completing happen there, so the row offers neither way
 * of picking beside it.
 */
function usePickedAndAtPacking(doc: WarehouseDocument): boolean {
  const packing = usePackingStepShown(doc);
  const { data: session } = useDocumentScanSession(doc.id, {
    enabled: packing,
    confirmedAt: doc.confirmed_at ?? null,
  });
  return packing && session?.status === "finished";
}

/**
 * Whether an unfinished scan session holds the document open: its line
 * answers are the document's own, so the manual form would fight the scans.
 */
function useOpenScanSession(doc: WarehouseDocument, enabled: boolean): boolean {
  const { data: session } = useDocumentScanSession(doc.id, {
    enabled,
    confirmedAt: doc.confirmed_at ?? null,
  });
  return session?.status === "active" || session?.status === "paused";
}

/**
 * A document page's action row: the warehouse's own actions, read off the
 * document's state, then what enabled modules add after them. The state is
 * the one the document is worked in (`workingStatus`): one parked for a
 * module switched off since is worked as confirmed.
 */
export function DocumentHeaderActions({ doc, ...actions }: HeaderActionsProps) {
  const isConfirmed = workingStatus(doc) === "CONFIRMED";
  const canStartPicking = isConfirmed && isPickedBeforePosting(doc.type);
  const picked = usePickedAndAtPacking(doc);
  const userId = useAuthStore((state) => state.user?.id);
  const scanSessionOpen = useOpenScanSession(doc, isConfirmed);
  return (
    <div className="flex gap-2 flex-wrap">
      <DocumentActionButtons
        isDraft={doc.status === "DRAFT"}
        isConfirmed={isConfirmed}
        docStatus={workingStatus(doc)}
        docType={doc.type}
        number={doc.number}
        createdBy={doc.created_by}
        isOwnEmptyReceipt={mayCancelOwnEmptyReceipt(doc, userId)}
        backorderId={doc.backorder_id}
        createdByModule={doc.created_by_module}
        stockAlreadyApplied={doc.stock_already_applied}
        isReversed={!!doc.reversed_by_id}
        canStartPicking={canStartPicking}
        pickingDone={picked}
        scanSessionOpen={scanSessionOpen}
        canStartReceiving={
          isConfirmed && ["IN", "INTERNAL_IN"].includes(doc.type)
        }
        {...actions}
      />
      {canStartPicking && (
        <PickListButton documentId={doc.id} number={doc.number} />
      )}
      <ModuleDocumentActions doc={doc} />
    </div>
  );
}
