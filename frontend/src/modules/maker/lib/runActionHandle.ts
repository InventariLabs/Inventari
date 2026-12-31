import { createRef } from "react";

/** What a part of a run offers the page's header to open it with. */
export interface RunActionHandle {
  open: () => void;
}

/** One handle for each part of a run that its header opens. */
export function createRunHandles() {
  return { finish: createRef<RunActionHandle>() };
}

export type RunHandles = ReturnType<typeof createRunHandles>;
