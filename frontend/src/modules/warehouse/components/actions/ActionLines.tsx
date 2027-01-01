import { Suspense, useEffect, type RefObject } from "react";
import { lazyPart, useLocationsById } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { lineFieldErrors } from "@/modules/warehouse/components/documentFormShared";
import { lineExtraFor } from "@/modules/warehouse/components/WorkspaceFormSlots";
import {
  PhoneLineByLine,
  type LineEntryHandle,
} from "@/modules/warehouse/components/actions/PhoneLineByLine";
import type { ActionDraft } from "@/modules/warehouse/hooks/useActionDraft";
import { listedLines } from "@/modules/warehouse/hooks/useDocumentWorkspaceState";

/** Lazy, so a phone does not download the desktop's line editor. */
const DesktopActionLines = lazyPart(
  () => import("@/modules/warehouse/components/actions/DesktopActionLines"),
);

interface ActionLinesProps {
  draft: ActionDraft;
  /** A phone enters the goods one by one, with big buttons. */
  phone: boolean;
  /** A picked record starts at all it holds (a move) rather than at one. */
  wholeRecord?: boolean;
  /** The screen's source field, which a search that found nothing opens. */
  sourceFieldId: string;
  /** A location label scanned where a product was expected. */
  onLocationScanned?: (locationId: string, name: string) => void;
  /**
   * Set on the screen that opens its lines to other modules' fields (Issue); a
   * move leaves it out.
   */
  extendedAs?: "issue";
  /** Takes the phone bar's presses (ActionFooter). */
  entry?: RefObject<LineEntryHandle>;
}

function lineExtras(draft: ActionDraft) {
  return lineExtraFor(
    "issue",
    draft.workspace,
    draft.extensions.registerBeforeSubmit,
  );
}

/**
 * What the action takes: the desktop's line editor, or one product at a time on
 * a phone. The lines name the stock records standing in the source, or anywhere
 * while no source is chosen for a write-off, whose record says where it is.
 */
export function ActionLines({
  draft,
  phone,
  wholeRecord = false,
  sourceFieldId,
  onLocationScanned,
  extendedAs,
  entry,
}: ActionLinesProps) {
  const { t } = useTranslation("warehouse");
  const { workspace } = draft;
  const { removeBlankLines } = workspace;
  const { byId: sourcePlace } = useLocationsById([workspace.sourceLocationId]);
  const sourceName = sourcePlace.get(workspace.sourceLocationId)?.name;
  const changeSource = () => document.getElementById(sourceFieldId)?.click();
  // Blank rows added on a wider screen have no place in the phone's list.
  useEffect(() => {
    if (phone) removeBlankLines();
  }, [phone, removeBlankLines, workspace.lines.length]);
  if (!phone)
    return (
      <Suspense fallback={null}>
        <DesktopActionLines
          draft={draft}
          sourceName={sourceName}
          onChangeSource={changeSource}
          onLocationScanned={onLocationScanned}
          renderLineExtra={extendedAs ? lineExtras(draft) : undefined}
          wholeRecord={wholeRecord}
        />
      </Suspense>
    );
  return (
    <PhoneLineByLine
      entry={entry}
      lines={listedLines(workspace.lines)}
      stockLocationId={workspace.sourceLocationId || null}
      stockLocationName={sourceName}
      onChangeSource={changeSource}
      partnerId={workspace.partnerId}
      merge={workspace.splitsAcrossRecords}
      writeOff={workspace.docType === "SCRAP"}
      wholeRecord={wholeRecord}
      lineErrors={lineFieldErrors(draft.errors, workspace.lines, t)}
      onLocationScanned={onLocationScanned}
      renderLineExtra={extendedAs ? lineExtras(draft) : undefined}
      onAdd={workspace.addOrIncrementLine}
      onRemove={(key) =>
        workspace.removeLine(
          workspace.lines.findIndex((line) => line._key === key),
        )
      }
      onChangeQuantity={(key, quantity) => {
        const index = workspace.lines.findIndex((line) => line._key === key);
        if (index >= 0) workspace.updateLine(index, { quantity });
      }}
    />
  );
}
