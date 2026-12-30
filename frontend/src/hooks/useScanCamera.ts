import { useState, useRef, useEffect, useSyncExternalStore } from "react";
import { setTorchAvailable } from "@/hooks/useTorchAvailable";
import { useCameraTurn } from "@/hooks/useCameraTurn";
import {
  getTopmostOverlaySheetPanel,
  hasAlertDialogOpen,
} from "@/components/ui/overlayStack";

import { logger } from "@/utils/logger";
import { cameraErrorMessage } from "@/lib/cameraErrors";
import { withoutGs1Marks } from "@/lib/scan/separatorKey";
import type { Html5Qrcode } from "html5-qrcode";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

interface UseScanCameraOptions {
  onCodeScanned: (code: string) => void;
  /**
   * Whether this caller's scanner is on screen. Only the scanner opened last
   * reads, so one opened over another takes the camera and gives it back. Omit on
   * a page with a single camera.
   */
  open?: boolean;
  /**
   * A code another screen's camera read just before this one took over; it is
   * likely still in view, so it is not read again until it has left.
   */
  alreadyRead?: string | null;
}

/**
 * The box both drawn (html5-qrcode shades outside it) and decoded, sized from the
 * picture as shown. Wide, so a 1-D code keeps its modules, and never taller than
 * the visible part of the picture, so the frame is not clipped.
 */
export function decodeRegion(
  videoWidth: number,
  videoHeight: number,
  visibleHeight: number = videoHeight,
) {
  const width = Math.floor(videoWidth * 0.9);
  const maxHeight = Math.min(videoHeight, visibleHeight) * 0.9;
  return { width, height: Math.floor(Math.min(width * 0.6, maxHeight)) };
}

// html5-qrcode sizes its decode canvas in CSS pixels, so a 288 px box holds a
// 95-module EAN at under 2 px per module. The canvas is sized to the camera
// pixels the box covers, longest edge capped to limit decode time.
const MAX_DECODE_EDGE = 1280;

// How often the second reader gets a frame while the bundled one fails: often
// enough for the two readings a report needs within a second, rarely enough to
// stay mostly in the cheaper reader.
const QR_FALLBACK_INTERVAL_MS = 500;

// The 1-D reader takes one black point per row, and a label on a mid-tone
// surround makes the quiet zone read as bars. So each pixel is judged against its
// own neighbourhood: clearly darker than the local mean is ink, else paper. A
// flat surround stays paper, grey ink on white stays ink.
export function binarizeLocally(image: ImageData, dropWide = false) {
  const { width, height, data } = image;
  const half = Math.max(4, width >> 4);
  const stride = width + 1;
  const sum = new Uint32Array(stride * (height + 1));
  const luma = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      row += luma[i] =
        (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
    }
  }
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const total =
        sum[y1 * stride + x1] -
        sum[y0 * stride + x1] -
        sum[y1 * stride + x0] +
        sum[y0 * stride + x0];
      const i = y * width + x;
      const ink = luma[i] * (x1 - x0) * (y1 - y0) < total * 0.85;
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = ink ? 0 : 255;
    }
    // A dark package edge beside the label would fill the quiet zone, so ink runs
    // longer than 1/40 of the width are dropped; a bar is only a few modules. A
    // separate pass, because a QR finder pattern is wider than a bar.
    if (!dropWide) continue;
    const widest = Math.max(4, width / 40);
    let start = 0;
    for (let x = 0; x <= width; x++) {
      const dark = x < width && data[(y * width + x) * 4] === 0;
      if (dark) continue;
      if (x - start > widest) {
        for (let k = start; k < x; k++) {
          const j = (y * width + k) * 4;
          data[j] = data[j + 1] = data[j + 2] = 255;
        }
      }
      start = x + 1;
    }
  }
}

/**
 * A second reader for frames the bundled decoder cannot read: html5-qrcode's
 * zxing port fails to *locate* some valid QR codes however clean the picture,
 * which in Safari and Firefox (no BarcodeDetector fallback) never scan. jsQR
 * reads them. It gets only some of the missed frames, as the bundled reader is
 * cheaper and more robust.
 */
interface QrFallback {
  /** Whether this frame is one to spend the second decoder on. */
  shouldRead: () => boolean;
  /** The text it read, for the same place the library's own reading goes. */
  onRead: (text: string) => void;
  /** The second decoder, loaded with the camera libraries. */
  decode: (image: ImageData) => string | null;
}

export function decodeAtCameraResolution(
  canvas: HTMLCanvasElement,
  fallback?: QrFallback,
) {
  const context = canvas.getContext("2d");
  if (!context) return;
  let frame = 0;
  const readFallback = (reader: QrFallback, picture: ImageData) => {
    const text = reader.decode(picture);
    if (text !== null) reader.onRead(text);
  };
  const draw = context.drawImage.bind(context) as (...a: unknown[]) => void;
  (context as { drawImage: unknown }).drawImage = (...args: unknown[]) => {
    const [source, , , sw, sh] = args as [
      unknown,
      number,
      number,
      number,
      number,
    ];
    if (args.length !== 9 || !(source instanceof HTMLVideoElement)) {
      return draw(...args);
    }
    // A reader being closed hands over a video with no picture left: sizes
    // that are not numbers cannot size the canvas or be read back from it.
    if (!(sw > 0 && sh > 0 && Number.isFinite(sw) && Number.isFinite(sh))) {
      return draw(...args);
    }
    const fit = Math.min(1, MAX_DECODE_EDGE / Math.max(sw, sh));
    // Assigning a size clears the bitmap, so only when it changes.
    const width = Math.max(1, Math.round(sw * fit));
    const height = Math.max(1, Math.round(sh * fit));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    draw(source, args[1], args[2], sw, sh, 0, 0, width, height);
    // One frame in three is left as seen, for faint print the threshold would
    // lose. The other two are thresholded, one also dropping wide ink (a package
    // edge), which a QR code cannot survive.
    const pass = frame++ % 3;
    if (pass === 0) {
      if (fallback && fallback.shouldRead()) {
        readFallback(fallback, context.getImageData(0, 0, width, height));
      }
      return;
    }
    const picture = context.getImageData(0, 0, width, height);
    // The second reader gets the frame as seen: its own threshold is part of why
    // it finds codes the library missed.
    if (fallback && fallback.shouldRead()) readFallback(fallback, picture);
    binarizeLocally(picture, pass === 2);
    context.putImageData(picture, 0, 0);
  };
}

export function whenDecodeCanvas(
  onCanvas: (canvas: HTMLCanvasElement) => void,
) {
  const find = () =>
    document.querySelector<HTMLCanvasElement>("#qr-reader #qr-canvas");
  const observer = new MutationObserver(() => {
    const canvas = find();
    if (!canvas) return;
    observer.disconnect();
    onCanvas(canvas);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

// html5-qrcode drops the promise of play() on its #qr-reader video, so a reader
// closed before playback starts leaves an unhandled AbortError. Only that
// rejection on that video is absorbed; other failures and videos still surface.
const ABSORBED_PLAY = Symbol.for("inventari.readerPlayAbortAbsorbed");

export function absorbReaderPlayAbort() {
  const proto = HTMLVideoElement.prototype as {
    play: ((this: HTMLVideoElement) => Promise<void>) & {
      [ABSORBED_PLAY]?: boolean;
    };
  };
  const play = proto.play;
  if (play[ABSORBED_PLAY]) return;
  const absorbing = function (this: HTMLVideoElement) {
    const started = play.call(this);
    if (this.closest?.("#qr-reader")) {
      started?.catch?.((err: unknown) => {
        if ((err as { name?: string } | null)?.name === "AbortError") return;
        return Promise.reject(err);
      });
    }
    return started;
  };
  absorbing[ABSORBED_PLAY] = true;
  proto.play = absorbing;
}

/** zxing's `DecodeHintType.ASSUME_GS1`. */
const ASSUME_GS1 = 7;

interface ZxingHolder {
  hints?: Map<number, unknown>;
}

/**
 * Keep a GS1-128's separators: the Code 128 reader drops every FNC1 unless told
 * the code may be GS1; then it writes `]C1` in front and ASCII 29 between
 * elements. A code without FNC1 reads unchanged. html5-qrcode has no option for
 * this hint.
 */
export function keepGs1Separators(reader: object) {
  const { qrcode } = reader as {
    qrcode?: { primaryDecoder?: ZxingHolder; secondaryDecoder?: ZxingHolder };
  };
  qrcode?.primaryDecoder?.hints?.set(ASSUME_GS1, true);
  qrcode?.secondaryDecoder?.hints?.set(ASSUME_GS1, true);
}

/**
 * What two readings of one symbol share: the browser detector and zxing alternate
 * frames and write a GS1 code with or without the symbology identifier and
 * leading separator.
 */
function symbolOf(text: string | null): string | null {
  return text === null ? null : withoutGs1Marks(text);
}

/** Whether a camera track can switch a torch on, by what the track reports. */
function hasTorch(track: MediaStreamTrack | null | undefined): boolean {
  const capabilities = track?.getCapabilities?.() as
    (MediaTrackCapabilities & { torch?: boolean }) | undefined;
  return Boolean(capabilities?.torch);
}

/**
 * Whether a question, list or keyboard sits over a full-screen camera: a code
 * drifting through view then would change the product under the person's hands.
 */
function readerIsSetAside(): boolean {
  const screen = document
    .getElementById("qr-reader")
    ?.closest("[data-scanner-screen]")
    ?.closest('[role="dialog"]');
  if (!screen) return false;
  if (hasAlertDialogOpen() || getTopmostOverlaySheetPanel() !== screen) {
    return true;
  }
  const typing = document.activeElement instanceof HTMLInputElement;
  const visible = window.visualViewport?.height ?? window.innerHeight;
  return typing && visible < window.innerHeight * 0.75;
}

const readerIsMounted = () => !!document.getElementById("qr-reader");

function subscribeToReader(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}

/**
 * The decode region and frame are sized once, at camera start. Any change of the
 * reader's box (phone turn, narrower window, split screen) restarts the camera;
 * not all of these raise an orientation event.
 */
function useRestartWhenReaderBoxChanges(
  isCameraRunning: boolean,
  aimedFor: { current: { width: number; height: number } | null },
  restart: () => void,
) {
  const restartRef = useRef(restart);
  restartRef.current = restart;
  useEffect(() => {
    if (!isCameraRunning) return;
    const restartForNewSize = () => {
      aimedFor.current = null;
      restartRef.current();
    };
    const orientation = window.matchMedia?.("(orientation: portrait)");
    orientation?.addEventListener("change", restartForNewSize);

    let settle: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(settle);
      // A drag fires a resize per frame; the box is read once it stops.
      settle = setTimeout(() => {
        const aimed = aimedFor.current;
        const reader = document.getElementById("qr-reader");
        if (!aimed || !reader) return;
        if (
          reader.clientWidth !== aimed.width ||
          reader.clientHeight !== aimed.height
        ) {
          restartForNewSize();
        }
      }, 250);
    };
    window.addEventListener("resize", onResize);
    return () => {
      orientation?.removeEventListener("change", restartForNewSize);
      window.removeEventListener("resize", onResize);
      clearTimeout(settle);
    };
  }, [isCameraRunning, aimedFor]);
}

// About a second of unread frames (20 fps, two tries each). Longer than a few
// blurred frames, short enough that showing the code again counts as a second
// piece.
const MISSES_TO_LEAVE_VIEW = 40;

// Two frames must read a code before it is reported: one frame's misread is
// not a piece on the shelf.
const CONSENSUS_REQUIRED = 2;

interface ReadState {
  lastReadCode: { current: string | null };
  readCount: { current: number };
  reportedCode: { current: string | null };
  missedAttempts: { current: number };
  zxingMissed: { current: boolean };
  onCodeScanned: { current: (code: string) => void };
}

/**
 * The callbacks for every frame of a camera run: a read (by either reader) and a
 * miss. Together they decide when a code counts once and when it has left and
 * come back as a second piece.
 */
function createReadHandlers(state: ReadState, isMounted: () => boolean) {
  const onDecoded = (decodedText: string) => {
    if (!isMounted()) return;
    const { reportedCode, missedAttempts, lastReadCode, readCount } = state;

    const symbol = symbolOf(decodedText);
    if (symbol === symbolOf(reportedCode.current)) {
      // Still the same code, nothing to report. Checked before
      // `readerIsSetAside`, so a held code keeps resetting the misses and is not
      // read again once the way clears.
      missedAttempts.current = 0;
      return;
    }
    if (readerIsSetAside()) return;
    // Some other code is in the frame, so the reported one has left it and
    // may be read as a new piece whenever it returns.
    reportedCode.current = null;
    missedAttempts.current = 0;

    if (symbol === symbolOf(lastReadCode.current)) {
      readCount.current++;
      // The reading that kept the separators says more than the one without.
      if (decodedText.length > (lastReadCode.current?.length ?? 0)) {
        lastReadCode.current = decodedText;
      }
    } else {
      lastReadCode.current = decodedText;
      readCount.current = 1;
      return;
    }

    if (readCount.current >= CONSENSUS_REQUIRED) {
      const read = lastReadCode.current ?? decodedText;
      lastReadCode.current = null;
      readCount.current = 0;
      reportedCode.current = read;
      state.onCodeScanned.current(read);
    }
  };

  const onMiss = () => {
    if (!isMounted()) return;
    const { reportedCode, missedAttempts } = state;
    state.zxingMissed.current = true;
    // An unreadable frame matters only for a reported code: unread long enough,
    // it is out of view. Counted in frames, not clock time, so a throttled page
    // cannot decide it.
    if (reportedCode.current === null) return;
    if (++missedAttempts.current < MISSES_TO_LEAVE_VIEW) return;
    reportedCode.current = null;
    missedAttempts.current = 0;
  };

  return { onDecoded, onMiss };
}

export function useScanCamera({
  onCodeScanned,
  open,
  alreadyRead = null,
}: UseScanCameraOptions) {
  const { t: tScan } = useTranslation("scan");

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastReadCode = useRef<string | null>(null);
  const readCount = useRef<number>(0);
  // One presence is one read: a held code decodes on every frame, so once
  // reported it stays reported until enough frames miss it or a different code
  // arrives.
  const reportedCode = useRef<string | null>(null);
  const missedAttempts = useRef<number>(0);
  // Whether the library's decoder is failing on this run (only then is the second
  // reader tried), and when that was last done.
  const zxingMissed = useRef(false);
  const lastQrFallbackAt = useRef(0);
  // A camera restart on a phone turn hands its reported code to the next run, so
  // a code still held is not counted again.
  const reportedBeforeTurn = useRef<string | null>(alreadyRead);
  // The size of the reader's box the running camera's frame was computed for.
  const aimedFor = useRef<{ width: number; height: number } | null>(null);
  // A ref: callers pass an inline arrow, which as an effect dependency would
  // restart the camera on every render.
  const onCodeScannedRef = useRef(onCodeScanned);
  onCodeScannedRef.current = onCodeScanned;

  const [scannerError, setScannerError] = useState<string | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(() => {
    return (
      window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 1024
    );
  });
  // What the device is doing, not what was asked: `isCameraActive` stays true
  // while the camera starts or refuses.
  const [isCameraRunning, setIsCameraRunning] = useState(false);
  const [isTorchOn, setIsTorchOn] = useState(false);

  // html5-qrcode keeps decoding a detached video, and a caller closing its panel
  // may not switch scanning off. So the camera runs only while #qr-reader is on
  // the page, and restarts when it returns.
  const isReaderMounted = useSyncExternalStore(
    subscribeToReader,
    readerIsMounted,
  );
  // A hidden page (screen lock, another app) must not hold the camera: the light
  // stays on and the stream is often dead on return. Hiding tears it down,
  // returning restarts it.
  const [isPageHidden, setIsPageHidden] = useState(
    () => document.visibilityState === "hidden",
  );
  useEffect(() => {
    const onVisibility = () =>
      setIsPageHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onVisibility);
    };
  }, []);
  const isTopmost = useCameraTurn("reader", open === true);
  const shouldRun =
    isCameraActive &&
    isReaderMounted &&
    !isPageHidden &&
    (open === undefined || isTopmost);
  // Still open, under a scanner opened over it: the pack in front of the
  // camera is the one already read when that scanner closes.
  const isUnderAnother = useRef(false);
  isUnderAnother.current = open === true && !isTopmost;

  // Kept so unmount can cancel the restart: a late state update after teardown
  // fails vitest as an unhandled error.
  const restartTimerRef = useRef<number | null>(null);

  const restartCamera = () => {
    if (restartTimerRef.current !== null) {
      clearTimeout(restartTimerRef.current);
    }
    setScannerError(null);
    setIsTorchOn(false);
    setTorchAvailable(false);
    setIsCameraRunning(false);
    setIsCameraActive(false);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      setIsCameraActive(true);
    }, 120);
  };

  const restartCameraRef = useRef(restartCamera);
  restartCameraRef.current = restartCamera;

  // Runs whether or not the camera ever started: the cooldown may be
  // pending while the camera effect below never mounted its cleanup.
  useEffect(() => {
    return () => {
      if (restartTimerRef.current !== null) {
        clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
    };
  }, []);

  const startCamera = () => {
    restartCamera();
  };

  const resumeCamera = () => {
    if (scannerRef.current) {
      try {
        scannerRef.current.resume();
      } catch {
        startCamera();
      }
    } else if (isCameraActive) {
      startCamera();
    }
    // Otherwise the camera was never asked for (a wide screen waits for "Start
    // Camera"): a refused typed code must not start it and show a camera error.
  };

  const pauseCamera = async () => {
    if (scannerRef.current?.isScanning) {
      try {
        await scannerRef.current.pause();
      } catch {
        // ignore if not scanning
      }
    }
  };

  const toggleTorch = async () => {
    if (scannerRef.current) {
      try {
        const state = !isTorchOn;
        const video = document.querySelector(
          "#qr-reader video",
        ) as HTMLVideoElement | null;
        const stream = video?.srcObject;
        const track =
          stream instanceof MediaStream ? stream.getVideoTracks()[0] : null;

        if (!hasTorch(track)) {
          toast.error(tScan("flashlightNotSupported"));
          return;
        }

        await scannerRef.current.applyVideoConstraints({
          advanced: [{ torch: state } as MediaTrackConstraintSet],
        } as MediaTrackConstraints);
        setIsTorchOn(state);
      } catch {
        toast.error(tScan("flashlightNotSupported"));
      }
    }
  };

  // A changed reader box leaves the decode region and frame stale, so the camera
  // restarts, keeping the reported code.
  useRestartWhenReaderBoxChanges(isCameraRunning, aimedFor, () => {
    reportedBeforeTurn.current = reportedCode.current;
    restartCameraRef.current();
  });

  // Camera lifecycle
  useEffect(() => {
    if (!shouldRun) return;
    reportedCode.current = reportedBeforeTurn.current;
    reportedBeforeTurn.current = null;
    zxingMissed.current = false;
    lastQrFallbackAt.current = 0;

    // A restarted reader reads a code still in view once more; only a turn or box
    // change carries the reported code over.
    const forgetReadState = () => {
      lastReadCode.current = null;
      readCount.current = 0;
      reportedCode.current = null;
      missedAttempts.current = 0;
      zxingMissed.current = false;
      lastQrFallbackAt.current = 0;
    };

    let isMounted = true;
    let timer: ReturnType<typeof setTimeout>;
    let isStarting = false;
    let stopWatchingCanvas = () => {};

    // Asked for now, so that a slow load overlaps the wait below; still loaded only
    // when a camera opens, not by every screen with a scan button.
    const readers = Promise.all([
      import("html5-qrcode"),
      import("@/hooks/qrFallback"),
    ]);
    // A failed load is shown by the await below.
    readers.catch(() => {});

    const initCamera = async () => {
      timer = setTimeout(async () => {
        if (!isMounted) return;
        if (isStarting) return;
        isStarting = true;

        try {
          if (scannerRef.current) {
            try {
              if (scannerRef.current.isScanning) {
                await scannerRef.current.stop();
              }
              scannerRef.current.clear();
            } catch {
              // ignore cleanup errors
            }
          }

          if (!document.getElementById("qr-reader")) {
            isStarting = false;
            return;
          }

          const [{ Html5Qrcode }, { decodeQrFallback }] = await readers;
          if (!isMounted) {
            isStarting = false;
            return;
          }

          // Built with every format the decoder knows, DataMatrix among
          // them: the list is the constructor's to take, not start()'s.
          const html5QrCode = new Html5Qrcode("qr-reader");
          keepGs1Separators(html5QrCode);
          scannerRef.current = html5QrCode;

          const config = {
            fps: 20,
            qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
              const reader = document.getElementById("qr-reader");
              const region = decodeRegion(
                viewfinderWidth,
                viewfinderHeight,
                reader?.clientHeight,
              );
              if (reader) {
                aimedFor.current = {
                  width: reader.clientWidth,
                  height: reader.clientHeight,
                };
              }
              // The scan screen draws its frame from these two numbers, so
              // the frame is the region the decoder reads, not a look-alike.
              reader?.parentElement?.style.setProperty(
                "--aim-w",
                `${region.width}px`,
              );
              reader?.parentElement?.style.setProperty(
                "--aim-h",
                `${region.height}px`,
              );
              return region;
            },
            aspectRatio: 1.0,
            // Without a size the browser picks 640x480, which leaves a
            // barcode too few pixels per module however the canvas is sized.
            videoConstraints: {
              facingMode: "environment",
              width: { ideal: MAX_DECODE_EDGE },
              height: { ideal: 720 },
            },
          };

          // Both readers feed the same consensus and "still in view" state, so a
          // code read by either is one code.
          const { onDecoded, onMiss } = createReadHandlers(
            {
              lastReadCode,
              readCount,
              reportedCode,
              missedAttempts,
              zxingMissed,
              onCodeScanned: onCodeScannedRef,
            },
            () => isMounted,
          );

          // The library creates #qr-canvas in its "playing" handler, after
          // start() has resolved, so the canvas is waited for, not looked up.
          stopWatchingCanvas = whenDecodeCanvas((decodeCanvas) =>
            decodeAtCameraResolution(decodeCanvas, {
              shouldRead: () => {
                if (!zxingMissed.current) return false;
                const at = performance.now();
                if (at - lastQrFallbackAt.current < QR_FALLBACK_INTERVAL_MS) {
                  return false;
                }
                lastQrFallbackAt.current = at;
                return true;
              },
              onRead: onDecoded,
              decode: decodeQrFallback,
            }),
          );
          absorbReaderPlayAbort();
          await html5QrCode.start(
            { facingMode: "environment" },
            config,
            (decodedText) => {
              // The library read the frame, so its locator is working again;
              // the second reader need not be asked until it next misses.
              zxingMissed.current = false;
              onDecoded(decodedText);
            },
            onMiss,
          );

          if (!isMounted) {
            try {
              await html5QrCode.stop();
            } catch {
              // ignore
            }
          } else {
            setIsCameraRunning(true);
            // The system can end the track on a visible page too (another app
            // takes the camera), and nothing else would notice.
            const video =
              document.querySelector<HTMLVideoElement>("#qr-reader video");
            const stream = video?.srcObject as MediaStream | null | undefined;

            stream?.getVideoTracks?.().forEach((track) =>
              track.addEventListener("ended", () => {
                if (isMounted) restartCameraRef.current();
              }),
            );
            setTorchAvailable(hasTorch(stream?.getVideoTracks?.()[0]));
          }
        } catch (err) {
          logger.error("Camera start error:", err);
          if (!isMounted) return;
          setIsCameraRunning(false);

          // The exception stays in the log; the screen gets a translated sentence
          // with the next step.
          setScannerError(
            cameraErrorMessage(
              err,
              { isSecureContext: window.isSecureContext !== false },
              tScan,
            ),
          );
        } finally {
          isStarting = false;
        }
      }, 500);
    };

    initCamera();

    return () => {
      isMounted = false;
      clearTimeout(timer);
      stopWatchingCanvas();
      if (isUnderAnother.current) {
        reportedBeforeTurn.current = reportedCode.current;
      }
      // The next start is a fresh reading.
      forgetReadState();
      // Every teardown (off, restart, unmount) means no more frames.
      setIsCameraRunning(false);
      setIsTorchOn(false);
      setTorchAvailable(false);

      if (!isStarting && scannerRef.current) {
        const stopScanner = async () => {
          try {
            await scannerRef.current?.stop();
          } catch {
            // ignore
          }
        };
        stopScanner();
      }
    };
  }, [shouldRun, tScan]);

  return {
    scannerError,
    isCameraActive,
    isCameraRunning,
    setIsCameraActive,
    isTorchOn,
    restartCamera,
    startCamera,
    resumeCamera,
    pauseCamera,
    toggleTorch,
  };
}
