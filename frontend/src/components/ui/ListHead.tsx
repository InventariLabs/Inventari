import { CardLink } from "@/components/ui/CardLink";

interface ListHeadProps {
  /** What the list under it holds: "Recently added", "5 places". */
  title: string;
  /** Both or neither: the way to all of them. */
  linkLabel?: string;
  linkHref?: string;
}

/** The quiet line over a framed list: what it holds and the way to the rest. */
export function ListHead({ title, linkLabel, linkHref }: ListHeadProps) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3">
      <h2 className="min-w-0 text-xs text-on-secondary">{title}</h2>
      {linkHref && linkLabel && (
        // A finger's target, in a line as high as its words.
        <CardLink to={linkHref} arrow className="-my-2.5 text-xs">
          {linkLabel}
        </CardLink>
      )}
    </div>
  );
}
