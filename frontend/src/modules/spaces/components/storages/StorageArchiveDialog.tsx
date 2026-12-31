/**
 * Archives a location: hides it from lists and pickers and relocates what it holds in
 * the same operation.
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { getEveryPage } from "@/lib/api/client";
import { invalidation } from "@/lib/api/invalidation";
import { storagesApi } from "@/lib/api/storages";
import { LocationTargetPicker } from "./LocationTargetPicker";

interface Props {
  open: boolean;
  storageId: string;
  /** Named in the title: the question says which place it is about. */
  name: string;
  /**
   * Locations directly inside. They are not archived with their parent but stay in the
   * lists, at the top level, and the confirm says so.
   */
  subLocations?: number;
  onOpenChange: (open: boolean) => void;
  onArchived: () => void;
}

export function StorageArchiveDialog({
  open,
  storageId,
  name,
  subLocations = 0,
  onOpenChange,
  onArchived,
}: Props) {
  const { t } = useTranslation(["locations", "common"]);
  const queryClient = useQueryClient();
  // Putaway rules exist only with the warehouse module; without it the request is a
  // 404.
  const enabledModules = useEnabledModulesOptional();
  const hasDocuments = enabledModules.includes("warehouse");
  /**
   * "unknown" is not "empty": the target picker must show, because the backend refuses
   * to archive a location holding items without a target.
   */
  const [summary, setSummary] = useState<"loading" | "unknown" | number>(
    "loading",
  );
  const [targetId, setTargetId] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  type PutawayRule = {
    is_active: boolean;
    target_location_id?: string | null;
    // Ordered shelves of the rule. `target_location_id` mirrors only the first, so
    // counting by it alone would miss rules naming this location later in the list.
    locations?: Array<{ location_id: string }>;
  };
  const [rules, setRules] = useState<PutawayRule[] | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSummary("loading");
    setRules(null);
    setTargetId(null);
    storagesApi
      .getSummary(storageId)
      // Only what stands on this location is relocated; the locations inside stay
      // active and keep their stock.
      .then((result) => {
        if (!cancelled) setSummary(result.items_count);
      })
      .catch(() => {
        if (!cancelled) setSummary("unknown");
      });
    if (!hasDocuments) {
      return () => {
        cancelled = true;
      };
    }
    // The plain API client on purpose: the rules belong to the warehouse module, this
    // question to storages.
    getEveryPage<PutawayRule>("/warehouse/putaway-rules")
      .then((all) => {
        if (!cancelled) setRules(all);
      })
      .catch(() => {
        if (!cancelled) setRules(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storageId, hasDocuments]);

  // An empty or missing `locations` means the rule has only the head shelf.
  const shelvesOf = (r: PutawayRule) =>
    r.locations?.length
      ? r.locations.map((l) => l.location_id)
      : r.target_location_id
        ? [r.target_location_id]
        : [];
  // Rules naming a place inside keep working, so only this location counts. Null
  // (unknown) shows no warning.
  const putawayRulesCount = rules
    ? rules.filter((r) => r.is_active && shelvesOf(r).includes(storageId))
        .length
    : null;

  const isUnknown = summary === "unknown";
  const needsTarget = typeof summary === "number" && summary > 0;
  // Unknown contents offer the picker without requiring it: an empty location archives
  // without a target.
  const showTarget = needsTarget || isUnknown;

  // A rejection must propagate: the dialog then stays open and shows the reason beside
  // the chosen target. Closing on failure would look like success.
  const handleConfirm = async () => {
    setIsPending(true);
    try {
      await storagesApi.archive(storageId, targetId ?? undefined);
      // Refreshes the tree and every picker too, not only the list the dialog was
      // opened from.
      invalidation.storages(queryClient, storageId);
      toast.success(t("locations:messages.storageArchived"));
      onOpenChange(false);
      onArchived();
    } finally {
      setIsPending(false);
    }
  };

  return (
    <ConfirmDialog
      open={open}
      title={t("locations:edit.archiveTitle", { name })}
      // Archiving is offered as the alternative to deletion, so the message says
      // whether and where it can be undone.
      message={[
        `${
          isUnknown
            ? t("locations:edit.archiveConfirmUnknown")
            : needsTarget
              ? t("locations:edit.archiveConfirmItems")
              : t("locations:edit.archiveConfirmEmpty")
        } ${t("locations:edit.archiveReversible")}`,
        subLocations > 0
          ? t("locations:edit.archiveSubLocations", { count: subLocations })
          : null,
        putawayRulesCount
          ? t("locations:edit.archivePutawayRules", {
              count: putawayRulesCount,
            })
          : null,
      ]
        .filter(Boolean)
        .join(" ")}
      variant="danger"
      confirmLabel={t("locations:edit.archive")}
      // Until the summary lands it is unknown whether a target is required.
      confirmDisabled={
        isPending || summary === "loading" || (needsTarget && !targetId)
      }
      onConfirm={handleConfirm}
      errorFallback={t("locations:errors.cannotArchive")}
      onCancel={() => onOpenChange(false)}
    >
      {showTarget && (
        <LocationTargetPicker
          label={t("locations:edit.archiveTargetLabel")}
          value={targetId ?? ""}
          onChange={(id) => setTargetId(id || null)}
          excludePlaces={[storageId]}
          clearable
          clearLabel={t("locations:edit.archiveTargetNone")}
          placeholder={t("locations:edit.archiveTargetNone")}
          searchPlaceholder={t("common:search")}
          emptyMessage={t("common:noResults")}
          title={t("locations:edit.archiveTargetLabel")}
          layer="confirm"
        />
      )}
    </ConfirmDialog>
  );
}
