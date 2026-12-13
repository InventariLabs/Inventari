import { useState } from "react";
import {
  storagesApi,
  type StorageMoveScope,
  type StorageReorgOperation,
} from "@/lib/api/storages";

export type MoveRelocation = NonNullable<StorageReorgOperation["relocation"]>;

type Commit = (operations: StorageReorgOperation[]) => Promise<unknown>;

/** What the question shows: the moves that carry stock, and how to answer. */
export interface MoveQuestionProps {
  scopes: StorageMoveScope[] | null;
  /** Saves the moves; the question stays up until this settles. */
  onAnswer: (choices: Record<number, MoveRelocation>) => Promise<void>;
  onCancel: () => void;
}

/**
 * Asks, before a batch of moves is saved, which of them physically happened.
 *
 * A move of a location that holds stock is either a correction of the layout
 * — the stock was always there — or a physical move, which records a move of
 * every product inside. The server is asked first what each move would carry
 * (a dry run of the same batch, read on its final tree); a batch whose moves
 * carry no stock, or one the server would refuse anyway, goes through as it
 * is, without a question nobody needs to answer.
 *
 * `ask` hands `commit` the operations with each answer on its move and
 * resolves to `true` once it has saved them, or to `false` when the person
 * moving backed out. A save that fails under the question leaves it open with
 * the answers on it and the reason inside; one that needed no question rejects
 * `ask` itself.
 */
export function useMoveQuestion() {
  const [pending, setPending] = useState<{
    scopes: StorageMoveScope[];
    answer: MoveQuestionProps["onAnswer"];
    cancel: () => void;
  } | null>(null);

  const ask = async (
    operations: StorageReorgOperation[],
    commit: Commit,
  ): Promise<boolean> => {
    const commitAll = async () => {
      await commit(operations);
      return true;
    };
    if (!operations.some((op) => op.op === "move")) return commitAll();
    const preview = await storagesApi.reorg(operations, { dryRun: true });
    // A refused batch is reported by the save itself, reason by reason.
    if (preview.rejections.length > 0) return commitAll();
    const holding = preview.moves.filter((scope) => scope.products > 0);
    if (holding.length === 0) return commitAll();
    return new Promise<boolean>((resolve) => {
      const close = (saved: boolean) => {
        setPending(null);
        resolve(saved);
      };
      // Escape reaches the question while a save is on its way; the save
      // decides then, not the keystroke.
      let saving = false;
      setPending({
        scopes: holding,
        answer: async (choices) => {
          saving = true;
          try {
            await commit(
              operations.map((op, index) =>
                choices[index] ? { ...op, relocation: choices[index] } : op,
              ),
            );
          } finally {
            saving = false;
          }
          close(true);
        },
        cancel: () => {
          if (!saving) close(false);
        },
      });
    });
  };

  const questionProps: MoveQuestionProps = {
    scopes: pending?.scopes ?? null,
    onAnswer: async (choices) => pending?.answer(choices),
    onCancel: () => pending?.cancel(),
  };

  return { ask, questionProps };
}
