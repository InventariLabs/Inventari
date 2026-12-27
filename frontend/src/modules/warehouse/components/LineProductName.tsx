import { Link } from "react-router-dom";

/**
 * A document line's product, linked to its page. A line written by hand, with
 * no product behind it, stays text.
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
