import { Link } from "react-router-dom";

/**
 * The product a document line names, leading to where it stands now. A line
 * written by hand, with no product behind it, stays text.
 */
export function LineProductName({
  name,
  templateId,
}: {
  name: string | null | undefined;
  templateId: string | null | undefined;
}) {
  if (!name || !templateId) return <>{name ?? "—"}</>;
  return (
    <Link
      to={`/inventory/stock?template=${templateId}`}
      className="inline-flex min-h-touch items-center text-on-primary hover:underline md:min-h-0"
    >
      {name}
    </Link>
  );
}
