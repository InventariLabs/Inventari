/** The day columns behind a row of bars. */
export function DayColumns({
  days,
  shaded,
}: {
  days: string[];
  shaded?: (day: string) => boolean;
}) {
  return (
    <div
      className="absolute inset-0 grid"
      style={{
        gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
      }}
    >
      {days.map((day) => (
        <div
          key={day}
          className={`border-l border-border ${shaded?.(day) ? "bg-surface-raised" : ""}`}
        />
      ))}
    </div>
  );
}

/** The present moment, while it is in view. */
export function NowLine({
  percent,
  className = "bg-primary-600",
}: {
  percent: number;
  className?: string;
}) {
  if (percent < 0 || percent > 100) return null;
  return (
    <div
      className={`absolute inset-y-0 w-0.5 ${className}`}
      style={{ left: `${percent}%` }}
    />
  );
}
