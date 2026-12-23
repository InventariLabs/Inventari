import { useEffect, useState } from "react";

/**
 * What the last refused scan said, kept beside the scan field. The next scan
 * replaces it, and so does anything else recorded on a line: a sentence saying
 * that nothing was counted would read as the answer to a count made since.
 */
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
