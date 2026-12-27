import { useEffect, useRef, useState } from "react";

/**
 * A boolean that resets after a delay ("Copied"). The timer is cancelled on
 * unmount, else vitest reports a late state set as an unhandled error.
 */
export function useAutoResetFlag(resetAfterMs: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timerRef = useRef<number | null>(null);

  // Runs whether or not arm() ever fired: the window may be pending while
  // the component never mounts its other cleanups.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const arm = () => {
    setOn(true);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setOn(false);
    }, resetAfterMs);
  };

  return [on, arm];
}
