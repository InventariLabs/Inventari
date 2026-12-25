import { createRef, type Ref } from "react";
import type { GoodBatchHandle } from "@/modules/maker/components/GoodBatchActions";

/** What a run's action offers a phone's header, which draws no button of it. */
export interface RunActionHandle {
  open: () => void;
}

/** What a run's action takes from a page that may offer its step elsewhere. */
export interface RunActionProps<Handle = RunActionHandle> {
  handle?: Ref<Handle>;
  /** No button is drawn: the page's header offers the step, through `handle`. */
  headless?: boolean;
}

/** One handle for each action of a run that opens something of its own. */
export function createRunHandles() {
  return {
    start: createRef<RunActionHandle>(),
    finish: createRef<RunActionHandle>(),
    reverse: createRef<RunActionHandle>(),
    goodBatch: createRef<GoodBatchHandle>(),
  };
}

export type RunHandles = ReturnType<typeof createRunHandles>;
