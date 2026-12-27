import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

/**
 * When a scan session's screen goes away by any route with the session open,
 * says the work is kept and calls *onLeave* to pause it. A reset to "idle" says
 * nothing about an ending; completed and cancelled disarm, as does the returned
 * function, called by the discarding exit before it resets.
 */
export function useLeftOpenNotice(
  phase: string,
  openPhases: readonly string[],
  onLeave?: () => void,
) {
  const { t } = useTranslation("warehouse");
  const armed = useRef(false);
  const message = useRef("");
  const leave = useRef(onLeave);
  useEffect(() => {
    leave.current = onLeave;
  }, [onLeave]);
  useEffect(() => {
    if (phase !== "idle") armed.current = openPhases.includes(phase);
  }, [phase, openPhases]);
  useEffect(() => {
    message.current = t("scanSession.leftOpen");
  }, [t]);
  useEffect(
    () => () => {
      if (!armed.current) return;
      toast(message.current);
      leave.current?.();
    },
    [],
  );
  return useCallback(() => {
    armed.current = false;
  }, []);
}
