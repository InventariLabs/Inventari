import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Card } from "@/components/ui/Card";

/**
 * The frame around the approvals slot. The slot may render nothing (no request
 * and no workflow), and only the approvals module knows, so the frame watches
 * its own content and hides while it is blank. It uses the `hidden` attribute,
 * not a class: the page's stack spacing skips hidden children, so the gap
 * closes too.
 */
export function DocumentApprovalCard({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [blank, setBlank] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBlank((el.textContent ?? "").trim() === "");
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => observer.disconnect();
  }, []);

  return (
    <Card ref={ref} hidden={blank} className="p-4 sm:p-6">
      {children}
    </Card>
  );
}
