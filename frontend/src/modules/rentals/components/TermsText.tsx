import { useLayoutEffect, useRef } from "react";

import { TERMS_PROSE, termsNodes } from "../lib/terms";

/** Terms as they print. */
export function TermsText({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.replaceChildren(termsNodes(html));
  }, [html]);
  return <div ref={ref} className={TERMS_PROSE} />;
}
