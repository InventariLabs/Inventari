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
 * Asks, before a batch of moves is saved, which of them physically happened: a moved
 * location with stock is either a layout correction or a physical move, which records a
 * move of every product inside. The server's dry run of the batch says what each move
 * carries; a batch that carries no stock, or that the server would refuse, goes through
 * without a question.
 *
 * `ask` hands `commit` the operations with each answer on its move and resolves to
 * `true` once saved, or to `false` when the user backed out. A save that fails under
 * the question leaves it open with the answers and the reason; one that needed no
 * question rejects `ask` itself.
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
      // Escape reaches the question while a save is under way; the save decides then.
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
