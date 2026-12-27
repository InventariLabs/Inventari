import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  apiErrorStatus,
  extractApiError,
  extractApiErrorCode,
  extractApiErrorRows,
} from "@/lib/errors";
import { useModules } from "@/contexts/ModulesContext";
import { useStoragesTree } from "@/hooks/queries/useStoragesTree";
import { useOfferedLocations } from "@/module-sdk";
import { usePostNewDocument } from "@/modules/warehouse/hooks/useDocuments";
import { useDocumentPartnerOptions } from "@/modules/warehouse/hooks/useDocumentPartnerOptions";
import { useDraftExtensions } from "@/modules/warehouse/hooks/useDraftExtensions";
import {
  listedLineCount,
  useDocumentWorkspaceState,
} from "@/modules/warehouse/hooks/useDocumentWorkspaceState";
import {
  readLastUsedLocations,
  rememberLastUsedLocations,
} from "@/modules/warehouse/lib/lastUsedLocations";
import type {
  DocumentType,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * A new action's source: the one last used, else the only warehouse. A dispatch
 * or move takes each line from its own shelf, so a whole warehouse is a sound
 * default.
 */
function defaultSource(
  remembered: string | undefined,
  offeredIds: ReadonlySet<string>,
  roots: Array<{ id: string }>,
): string {
  if (remembered && offeredIds.has(remembered)) return remembered;
  return roots.length === 1 ? roots[0].id : "";
}

/**
 * No response, or a 502/503/504 gateway answer: the press may have landed.
 * Resent under the same key, it posts once.
 */
function answerWasLost(error: unknown): boolean {
  const status = apiErrorStatus(error);
  return status === null || status === 502 || status === 503 || status === 504;
}

/** Marks the quantity of the lines a stock refusal names, by stock record, else
 * by product. */
function shortLineErrors(
  error: unknown,
  lines: ReturnType<typeof useDocumentWorkspaceState>["lines"],
): Record<string, string> {
  if (!extractApiErrorCode(error)?.startsWith("DOCUMENT_INSUFFICIENT_STOCK")) {
    return {};
  }
  const refused = extractApiErrorRows(error, "lines") ?? [];
  const isRefused = (line: (typeof lines)[number]) =>
    refused.some((row) =>
      line.item_id
        ? row.item_id === line.item_id
        : row.product_template_id === line.product_template_id,
    );
  return Object.fromEntries(
    lines
      .filter(isRefused)
      .map((line) => [`line.${line._key}.quantity`, "errors.lineShort"]),
  );
}

/** Focus the first refused field. */
function focusFirstInvalid() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
}

/**
 * A one-screen action (issue, move), from the first line to the posted
 * document. Only what the chosen type carries is sent: the issue screen keeps
 * one draft while its type changes, so a delivery's customer must not ride on a
 * write-off.
 */
export function useActionDraft(initialType: DocumentType) {
  const { t } = useTranslation("warehouse");
  const { isModuleEnabled } = useModules();
  const partnersEnabled = isModuleEnabled("partners");
  const workspace = useDocumentWorkspaceState({ initialType, partnersEnabled });
  const { docType, partnerId, sourceLocationId, setSourceLocationId } =
    workspace;
  // Only places that may hold stock, never one another module claims (goods
  // there never show in Occupancy or labels). Only the tree's top is read, for
  // the default source; pickers search on the server.
  const { data: roots } = useStoragesTree(undefined, {
    excludeModuleContexts: true,
    depth: 1,
    counts: false,
  });
  const remembered = useMemo(
    () => readLastUsedLocations()[docType]?.source,
    [docType],
  );
  const { data: rememberedOffered, isError: offeredFailed } =
    useOfferedLocations([remembered]);
  const picker = useDocumentPartnerOptions({ type: docType }, partnerId);
  const [attempted, setAttempted] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [postErrorCode, setPostErrorCode] = useState<string | null>(null);
  const [shortLines, setShortLines] = useState<Record<string, string>>({});
  // Holds only while the list is empty, unlike a failed post.
  const [noLinesAsked, setNoLinesAsked] = useState(false);
  const post = usePostNewDocument();
  // What other modules' fields on the screen save before the press is sent.
  const extensions = useDraftExtensions();
  // The server remembers a press's key: the same body sent again (double click,
  // lost answer) returns the first document. A changed line gets a new key.
  const press = useRef<{ key: string; body: string } | null>(null);
  // While a module saves its fields nothing is sent yet: the ref blocks a
  // second press at once, the state shows on the button.
  const preparing = useRef(false);
  const [isPreparing, setIsPreparing] = useState(false);

  // Once, when the places arrive: a later choice of "none" is the reader's.
  const sourceDefaulted = useRef(false);
  // A failed check does not say the place is gone: keep it as the default; the
  // server refuses an unusable one.
  const rememberedKnown =
    !remembered || rememberedOffered !== undefined || offeredFailed;
  useEffect(() => {
    if (sourceDefaulted.current || roots === undefined || !rememberedKnown) {
      return;
    }
    sourceDefaulted.current = true;
    if (!sourceLocationId) {
      setSourceLocationId(
        defaultSource(
          remembered,
          new Set(
            offeredFailed && remembered ? [remembered] : rememberedOffered,
          ),
          roots,
        ),
      );
    }
  }, [
    roots,
    rememberedKnown,
    remembered,
    rememberedOffered,
    offeredFailed,
    sourceLocationId,
    setSourceLocationId,
  ]);

  // The blank row the workspace opens with is not a line anybody entered.
  const entered = workspace.lines.filter(
    (line) => !!line.item_id || !!line.name.trim(),
  );
  // Rows added and left blank are on screen and refused by the check, so the
  // footer and the "no lines" answer count them.
  const lineCount = listedLineCount(workspace.lines);
  const errors: Record<string, string> = {
    ...shortLines,
    // A line whose record stands off the chosen place is marked before any
    // attempt to post.
    ...workspace.placeErrors,
    ...(attempted ? workspace.validateForm(picker.selectedPartnerOffered) : {}),
  };

  const source = workspace.requiresSource ? sourceLocationId : "";
  const target = workspace.requiresTarget ? workspace.targetLocationId : "";
  const data = {
    ...workspace.toCreatePayload(),
    partner_id: docType === "OUT" ? partnerId || undefined : undefined,
    source_location_id: source || undefined,
    target_location_id: target || undefined,
  };
  const body = JSON.stringify(data);
  // A refusal answers what was sent, not a draft changed since.
  const [shownFor, setShownFor] = useState(body);
  if (shownFor !== body) {
    setShownFor(body);
    setPostError(null);
    setPostErrorCode(null);
    setShortLines({});
  }

  const submit = (onPosted: (document: WarehouseDocument) => void) => {
    if (preparing.current) return;
    setAttempted(true);
    setPostError(null);
    setPostErrorCode(null);
    setShortLines({});
    setNoLinesAsked(lineCount === 0);
    if (lineCount === 0) return;
    const refused = workspace.validateForm(picker.selectedPartnerOffered);
    if (Object.keys(refused).length > 0) {
      focusFirstInvalid();
      return;
    }
    if (press.current?.body !== body) {
      press.current = { key: crypto.randomUUID(), body };
    }
    const key = press.current.key;
    const fail = (error: unknown) => {
      setShortLines(shortLineErrors(error, workspace.lines));
      setPostErrorCode(extractApiErrorCode(error));
      setPostError(
        answerWasLost(error)
          ? t("errors.postConnectionLost")
          : extractApiError(error, t("errors.postNowFailed")),
      );
    };
    const send = () =>
      post.mutate(
        { data, key },
        {
          onSuccess: (document) => {
            press.current = null;
            rememberLastUsedLocations(docType, source, target);
            onPosted(document);
          },
          onError: fail,
        },
      );
    // Without a contributor the press is sent in the same tick, as before.
    if (!extensions.hasCallbacks()) {
      send();
      return;
    }
    // A module's refusal never reached the server, so it is not a lost answer.
    preparing.current = true;
    setIsPreparing(true);
    extensions
      .runBeforeSubmit()
      .then(send, (error: unknown) => {
        setPostErrorCode(extractApiErrorCode(error));
        setPostError(extractApiError(error, t("errors.postNowFailed")));
      })
      .finally(() => {
        preparing.current = false;
        setIsPreparing(false);
      });
  };

  return {
    workspace,
    picker,
    partnersEnabled,
    extensions,
    entered,
    lineCount,
    errors,
    postError:
      postError ??
      (noLinesAsked && lineCount === 0 ? t("lines.noLines") : null),
    postErrorFix:
      postErrorCode === "DOCUMENT_PARTNER_TAX_ID_REQUIRED" &&
      docType === "OUT" &&
      partnerId
        ? {
            to: `/partners?edit=${partnerId}`,
            label: t("receive.errors.openPartner"),
          }
        : null,
    isPosting: post.isPending || isPreparing,
    submit,
  };
}

export type ActionDraft = ReturnType<typeof useActionDraft>;
