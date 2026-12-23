import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/**
 * The cameras open on the page, in the order they were opened, once for the
 * readers and once for the views that draw them. A scanner can open over
 * another — the lot's own camera over the session's — and there is one
 * `#qr-reader` box and one device, so only the last one opened has them.
 */
const openCameras = { reader: [] as object[], view: [] as object[] };
const listeners = new Set<() => void>();

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};

/** Whether this camera is open and nothing was opened over it. */
export function useCameraTurn(
  kind: keyof typeof openCameras,
  open: boolean,
): boolean {
  const [camera] = useState<object>(() => ({}));
  const cameras = openCameras[kind];
  useLayoutEffect(() => {
    if (!open) return;
    cameras.push(camera);
    listeners.forEach((notify) => notify());
    return () => {
      cameras.splice(cameras.indexOf(camera), 1);
      listeners.forEach((notify) => notify());
    };
  }, [cameras, camera, open]);
  return useSyncExternalStore(
    subscribe,
    () => cameras[cameras.length - 1] === camera,
  );
}

/**
 * Whether an opened scanner covers the whole screen, as it does on a phone:
 * what a code came to is then said over the camera, not in the page under it.
 */
export const useCameraFillsScreen = () => useMediaQuery("(max-width: 767px)");
