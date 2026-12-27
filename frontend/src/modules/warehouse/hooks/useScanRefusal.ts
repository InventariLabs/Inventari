import { useEffect, useState } from "react";

/** The last refused scan's sentence. The next scan or any other count on a line
 * clears it, or "nothing was counted" would read as about that count. */
export function useScanRefusal<Line extends { id: string; status: string }>(
  lines: Line[],
  countOf: (line: Line) => number,
) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const recorded = lines
    .map((line) => `${line.id}:${line.status}:${countOf(line)}`)
    .join();
  useEffect(() => {
    setRefusal(null);
  }, [recorded]);
  return [refusal, setRefusal] as const;
}
