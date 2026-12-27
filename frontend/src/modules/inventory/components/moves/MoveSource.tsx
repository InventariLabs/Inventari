import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/Badge";

/**
 * What a movement came from: its number, or its kind where it has none. A
 * link, in the colour other document numbers have, where a page shows it; a
 * badge where none does.
 */
export function MoveSource({
  href,
  kind,
  number,
}: {
  href: string | null;
  kind: string;
  number: string | undefined;
}) {
  if (!href) return <Badge variant="secondary">{number ?? kind}</Badge>;
  return (
    <Link
      to={href}
      className="inline-flex min-h-touch items-center md:min-h-8 font-medium text-on-primary hover:underline"
      aria-label={number ? `${kind} ${number}` : kind}
    >
      {number ?? kind}
    </Link>
  );
}
