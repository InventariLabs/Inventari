import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { storagesApi } from "@/lib/api/storages";
import type { StorageReorgOperation } from "@/lib/api/storages";
import { invalidation } from "@/lib/api/invalidation";
import { extractApiError, ReadableError } from "@/lib/errors";
import { useMoveQuestion } from "@/modules/spaces/hooks/useMoveQuestion";

export interface StorageMove {
  id: string;
  parent_id: string | null;
}

/**
 * Moves locations through the reorganization endpoint, which applies a batch
 * atomically, so there is no draft state or Save button. Undo is the same call with the
 * parents from before the move.
 */
export function useStorageMove() {
  const { t } = useTranslation(["locations", "common"]);
  const queryClient = useQueryClient();
  const moveQuestion = useMoveQuestion();
  const [isMoving, setIsMoving] = useState(false);

  // The parents before the move, which undo restores; read at the moment of the move.
  const parentsOf = async (
    ids: string[],
  ): Promise<Map<string, string | null>> => {
    const page = await storagesApi.getPage({
      ids,
      usage: "all",
      include_archived: true,
      counts: false,
      limit: Math.min(ids.length, 200),
    });
    return new Map(page.items.map((row) => [row.id, row.parent_id ?? null]));
  };

  const operationsFor = (moves: StorageMove[]): StorageReorgOperation[] =>
    moves.map((move) => ({
      op: "move",
      id: move.id,
      parent_id: move.parent_id,
    }));

  const apply = async (operations: StorageReorgOperation[]) => {
    const result = await storagesApi.reorg(operations);
    if (!result.applied) {
      // The server's reason is meant for the reader; a plain Error would be shown as
      // the generic failure.
      throw new ReadableError(
        result.rejections[0]?.reason ?? t("locations:move.rejected"),
      );
    }
    invalidation.storages(queryClient);
  };

  const undo = async (before: StorageMove[]) => {
    try {
      await apply(operationsFor(before));
      toast.success(t("locations:move.undoDone"));
    } catch (error) {
      toast.error(extractApiError(error, t("locations:move.undoFailed")));
    }
  };

  const move = async (moves: StorageMove[]) => {
    if (moves.length === 0 || isMoving) return;
    setIsMoving(true);
    try {
      const parents = await parentsOf(moves.map((move) => move.id));
      const before = moves.map((move) => ({
        id: move.id,
        parent_id: parents.get(move.id) ?? null,
      }));
      // Asks whether moves that carry stock are physical; backing out moves nothing.
      const moved = await moveQuestion.ask(operationsFor(moves), apply);
      if (!moved) return;
      toast.success(t("locations:move.moved", { count: moves.length }), {
        action: {
          label: t("locations:move.undo"),
          onClick: () => void undo(before),
        },
      });
    } catch (error) {
      toast.error(extractApiError(error, t("locations:move.failed")));
    } finally {
      setIsMoving(false);
    }
  };

  return { move, isMoving, moveQuestion: moveQuestion.questionProps };
}
