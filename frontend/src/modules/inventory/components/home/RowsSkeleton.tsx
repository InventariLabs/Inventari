import { Card } from "@/module-sdk";

/** The frame of a list whose rows have not arrived. */
export function RowsSkeleton() {
  return (
    <Card aria-busy="true" className="divide-y divide-border px-3">
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex min-h-record-row items-center">
          <span className="h-4 w-2/3 animate-pulse rounded bg-surface-inset" />
        </div>
      ))}
    </Card>
  );
}
