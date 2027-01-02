import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { PageAction } from "@/module-sdk";
import { usePickListAction } from "@/modules/warehouse/components/picking/PickListButton";
import {
  DocumentActionButtons,
  type ActionApproval,
  type ActionDocument,
  type ActionHandlers,
  type ActionPending,
} from "@/modules/warehouse/components/DocumentActionButtons";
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
 * What enabled modules add to a document's actions, for a reader who may write
 * documents. One press at a time; when it resolves the document is read again,
 * so what the module changed shows at once. The module's own sentence says how
 * it went, a refusal included.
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

interface HeaderActionsProps {
  doc: WarehouseDocument;
  /** What the page alone knows about the document. */
  offers?: Pick<ActionDocument, "isPlanned" | "canUndo">;
  approval?: ActionApproval;
  pending: ActionPending;
  handlers: ActionHandlers;
  onSessionComplete: ScanSessionDoors["onComplete"];
  t: (key: string, options?: Record<string, unknown>) => string;
}

/**
 * Whether a dispatch's picking scan has ended and its Pack step stands on the
 * page: packing and completing happen there, so the row offers no way of
 * picking.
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
 * Whether an unfinished scan session holds the document open: its line answers
 * are the document's own, so the manual form would fight the scans.
 */
function useOpenScanSession(doc: WarehouseDocument, enabled: boolean): boolean {
  const { data: session } = useDocumentScanSession(doc.id, {
    enabled,
    confirmedAt: doc.confirmed_at ?? null,
  });
  return session?.status === "active" || session?.status === "paused";
}

function documentFacts(
  doc: WarehouseDocument,
  userId: string | undefined,
): ActionDocument {
  const status = workingStatus(doc);
  return {
    isDraft: doc.status === "DRAFT",
    isConfirmed: status === "CONFIRMED",
    docStatus: status,
    docType: doc.type,
    number: doc.number,
    createdBy: doc.created_by,
    isOwnEmptyReceipt: mayCancelOwnEmptyReceipt(doc, userId),
    backorderId: doc.backorder_id,
    createdByModule: doc.created_by_module,
    stockAlreadyApplied: doc.stock_already_applied,
    requestedBy: doc.requested_by,
    isReversed: !!doc.reversed_by_id,
    isItselfACorrection: !!doc.corrects_document_id,
  };
}

/**
 * The warehouse's own actions, then what enabled modules add. The state is
 * `workingStatus`: a document parked for a module switched off since is worked
 * as confirmed.
 */
export function DocumentHeaderActions({
  doc,
  offers,
  approval,
  pending,
  handlers,
  onSessionComplete,
  t,
}: HeaderActionsProps) {
  const userId = useAuthStore((state) => state.user?.id);
  const facts = documentFacts(doc, userId);
  const { isConfirmed } = facts;
  const canStartPicking = isConfirmed && isPickedBeforePosting(doc.type);
  const picked = usePickedAndAtPacking(doc);
  const scanSessionOpen = useOpenScanSession(doc, isConfirmed);
  const pickList = usePickListAction({
    documentId: doc.id,
    number: doc.number,
  });
  const fromModules = useModuleActions(doc);
  // From `md` up the session's notice holds its own buttons.
  const session = useScanSession({
    document: doc,
    onResumeReceiving: () => handlers.onStartReceiving?.(),
    onResumePicking: () => handlers.onStartPicking?.(),
    onComplete: onSessionComplete,
    isCompletePending: pending.isCompletePending,
  });
  const fromSession =
    session?.actions.map((action): PageAction => ({
      ...action,
      only: "phone",
    })) ?? [];
  return (
    <>
      <DocumentActionButtons
        doc={{ ...facts, ...offers }}
        approval={approval}
        scan={{
          canStartPicking,
          pickingDone: picked,
          scanSessionOpen,
          noticeLeads: session?.actions.some((a) => a.role === "next"),
          canStartReceiving:
            isConfirmed && ["IN", "INTERNAL_IN"].includes(doc.type),
        }}
        pending={pending}
        handlers={handlers}
        others={[
          ...fromSession,
          ...(canStartPicking ? [pickList] : []),
          ...fromModules,
        ]}
        t={t}
      />
      {session?.dialogs}
    </>
  );
}
