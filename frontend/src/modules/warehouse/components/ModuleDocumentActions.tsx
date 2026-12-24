import { useState, type ComponentProps } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { PageAction } from "@/module-sdk";
import { usePickListAction } from "@/modules/warehouse/components/picking/PickListButton";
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
import {
  useScanSession,
  type ScanSessionDoors,
} from "@/modules/warehouse/components/DocumentScanSessionNotice";
import { useDocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import { usePackingStepShown } from "@/modules/warehouse/components/packing/DocumentPackingStep";
import {
  isPickedBeforePosting,
  mayCancelOwnEmptyReceipt,
  type WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * What enabled modules add to a document's actions.
 *
 * Offered to a reader who may write documents, like the page's own actions.
 * One press at a time; when it resolves the document is read again, so what
 * the module changed — a field it filled, a hold it lifted — shows at once.
 * The module's own sentence says how it went, a refusal's included.
 */
function useModuleActions(doc: WarehouseDocument): PageAction[] {
  const { t } = useTranslation();
  const canWrite = useCanWrite("warehouse");
  const { actions } = useDocumentContributions();
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<string | null>(null);

  if (!canWrite) return [];
  const view = toDocumentView(doc);
  return actions
    .filter((action) => !action.isAvailable || action.isAvailable(view))
    .map((action) => {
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
      return {
        id,
        label: t(action.label),
        icon: Icon ? <Icon size={14} /> : undefined,
        variant: "outline",
        disabled: running !== null,
        onSelect: () => void press(),
      };
    });
}

type HeaderActionsProps = Omit<
  ComponentProps<typeof DocumentActionButtons>,
  | "isDraft"
  | "isConfirmed"
  | "docStatus"
  | "docType"
  | "canStartPicking"
  | "canStartReceiving"
  | "others"
> & {
  doc: WarehouseDocument;
  /** Completes the document with what its scan session counted. */
  onSessionComplete: ScanSessionDoors["onComplete"];
};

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
 * A document page's actions: the warehouse's own, read off the document's
 * state, then what enabled modules add after them. The state is
 * the one the document is worked in (`workingStatus`): one parked for a
 * module switched off since is worked as confirmed.
 */
export function DocumentHeaderActions({
  doc,
  onSessionComplete,
  ...actions
}: HeaderActionsProps) {
  const isConfirmed = workingStatus(doc) === "CONFIRMED";
  const canStartPicking = isConfirmed && isPickedBeforePosting(doc.type);
  const picked = usePickedAndAtPacking(doc);
  const userId = useAuthStore((state) => state.user?.id);
  const scanSessionOpen = useOpenScanSession(doc, isConfirmed);
  const pickList = usePickListAction({
    documentId: doc.id,
    number: doc.number,
  });
  const fromModules = useModuleActions(doc);
  // From `md` up the session's notice holds its own buttons.
  const session = useScanSession({
    document: doc,
    onResumeReceiving: () => actions.onStartReceiving?.(),
    onResumePicking: () => actions.onStartPicking?.(),
    onComplete: onSessionComplete,
    isCompletePending: actions.isCompletePending,
  });
  const fromSession =
    session?.actions.map((action): PageAction => ({
      ...action,
      only: "phone",
    })) ?? [];
  return (
    <>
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
        others={[
          ...fromSession,
          ...(canStartPicking ? [pickList] : []),
          ...fromModules,
        ]}
      />
      {session?.dialogs}
    </>
  );
}
