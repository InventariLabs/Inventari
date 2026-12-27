import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useMediaQuery } from "@/hooks/useMediaQuery";

/**
 * Open cameras in opening order, for readers and for views: there is one
 * `#qr-reader` and one device, so only the last opened has them.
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

/** Whether a scanner covers the screen (phone), so results show over the camera. */
export const useCameraFillsScreen = () => useMediaQuery("(max-width: 767px)");
