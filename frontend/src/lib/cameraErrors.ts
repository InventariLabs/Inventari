/**
 * Which sentence a camera refusal deserves. The browser's own words are English
 * and do not say what to do, while the causes ask for different actions: a
 * permission to grant, an address to open over HTTPS, a device with no camera,
 * a camera that cannot meet the constraints, an application holding it.
 */
export type CameraErrorKey =
  | "errorInsecureContext"
  | "errorCameraPermission"
  | "errorCameraNotFound"
  | "errorCameraOverconstrained"
  | "errorCameraBusy"
  | "errorCameraUnavailable";

interface CameraErrorContext {
  /** `window.isSecureContext` — false on plain http, which forbids the camera. */
  isSecureContext: boolean;
}

/**
 * html5-qrcode rejects with a plain string as often as with an Error
 * ("NotAllowedError: Permission denied"), so the name is read off both.
 */
function names(error: unknown): string {
  const named = (error as { name?: string } | null)?.name;
  return `${named ?? ""} ${String(error)}`;
}

export function cameraErrorKey(
  error: unknown,
  { isSecureContext }: CameraErrorContext,
): CameraErrorKey {
  // First, because an insecure page fails before any permission is asked for,
  // and the browser's name for that failure varies by vendor.
  if (!isSecureContext) return "errorInsecureContext";

  const said = names(error);
  const saidAny = (...candidates: string[]) =>
    candidates.some((candidate) => said.includes(candidate));

  if (saidAny("NotAllowedError", "SecurityError", "PermissionDeniedError")) {
    return "errorCameraPermission";
  }
  if (saidAny("NotFoundError", "DevicesNotFoundError")) {
    return "errorCameraNotFound";
  }
  // The camera is there but refused the constraints: a laptop whose only camera
  // faces the user, asked for `facingMode: "environment"`.
  if (saidAny("OverconstrainedError")) {
    return "errorCameraOverconstrained";
  }
  if (saidAny("NotReadableError", "TrackStartError", "AbortError")) {
    return "errorCameraBusy";
  }
  // Everything else, NotSupportedError included.
  return "errorCameraUnavailable";
}

/**
 * The sentence itself. A `switch` with literal keys rather than `t(key)`, so
 * the catalogue gate can see that these six are used.
 */
export function cameraErrorMessage(
  error: unknown,
  context: CameraErrorContext,
  t: (key: string) => string,
): string {
  switch (cameraErrorKey(error, context)) {
    case "errorInsecureContext":
      return t("scan:errorInsecureContext");
    case "errorCameraPermission":
      return t("scan:errorCameraPermission");
    case "errorCameraNotFound":
      return t("scan:errorCameraNotFound");
    case "errorCameraOverconstrained":
      return t("scan:errorCameraOverconstrained");
    case "errorCameraBusy":
      return t("scan:errorCameraBusy");
    case "errorCameraUnavailable":
      return t("scan:errorCameraUnavailable");
  }
}
