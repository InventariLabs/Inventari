import { useSyncExternalStore } from "react";

// A page has one reader (`qr-reader`), so torch availability is one shared fact.
let torchAvailable = false;
const torchListeners = new Set<() => void>();

export function setTorchAvailable(available: boolean) {
  if (available === torchAvailable) return;
  torchAvailable = available;
  torchListeners.forEach((notify) => notify());
}

/** Whether the started camera's track reports a torch. */
export function useTorchAvailable(): boolean {
  return useSyncExternalStore(
    (notify) => {
      torchListeners.add(notify);
      return () => torchListeners.delete(notify);
    },
    () => torchAvailable,
  );
}
