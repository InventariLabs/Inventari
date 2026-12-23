/**
 * The code to scan for a line, printed under its product's name: whole, since
 * it is compared with the one on the carton.
 */
export function ProductCode({ code }: { code: string | null | undefined }) {
  if (!code) return null;
  return (
    <span className="block text-xs font-normal text-on-secondary [overflow-wrap:anywhere]">
      {code}
    </span>
  );
}
