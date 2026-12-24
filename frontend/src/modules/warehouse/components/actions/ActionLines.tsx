import { lazy, Suspense, useEffect, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { lineFieldErrors } from "@/modules/warehouse/components/documentFormShared";
import { lineExtraFor } from "@/modules/warehouse/components/WorkspaceFormSlots";
import {
  PhoneLineByLine,
  type LineEntryHandle,
} from "@/modules/warehouse/components/actions/PhoneLineByLine";
import type { ActionDraft } from "@/modules/warehouse/hooks/useActionDraft";
import { listedLines } from "@/modules/warehouse/hooks/useDocumentWorkspaceState";

/** The desktop's line editor stays out of what a phone downloads. */
const DesktopActionLines = lazy(
  () => import("@/modules/warehouse/components/actions/DesktopActionLines"),
);

interface ActionLinesProps {
  draft: ActionDraft;
  /** A phone enters the goods one by one, with big buttons. */
  phone: boolean;
  /** A picked record starts at all it holds (a move) rather than at one. */
  wholeRecord?: boolean;
  /** A location label scanned where a product was expected. */
  onLocationScanned?: (locationId: string, name: string) => void;
  /**
   * Set on the screens that open their lines to other modules' fields (Issue);
   * a move leaves it out and its lines stay as they are.
   */
  extendedAs?: "issue";
  /** Takes the phone bar's presses (ActionFooter). */
  entry?: RefObject<LineEntryHandle>;
}

/** Other modules' fields under each line of the issue screen. */
function lineExtras(draft: ActionDraft) {
  return lineExtraFor(
    "issue",
    draft.workspace,
    draft.extensions.registerBeforeSubmit,
  );
}

/**
 * What the action takes, from the place it takes it from: the desktop's line
 * editor, or one product at a time on a phone. Either way the lines name the
 * stock records standing in the source — or anywhere, while no source is
 * chosen for a write-off, whose record says where it is.
 */
export function ActionLines({
  draft,
  phone,
  wholeRecord = false,
  onLocationScanned,
  extendedAs,
  entry,
}: ActionLinesProps) {
  const { t } = useTranslation("warehouse");
  const { workspace } = draft;
  const { removeBlankLines } = workspace;
  // Blank rows added on a wider screen have no place in the phone's list.
  useEffect(() => {
    if (phone) removeBlankLines();
  }, [phone, removeBlankLines, workspace.lines.length]);
  if (!phone)
    return (
      <Suspense fallback={null}>
        <DesktopActionLines
          draft={draft}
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
