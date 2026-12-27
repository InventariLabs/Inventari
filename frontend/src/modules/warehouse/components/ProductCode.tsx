/**
 * The code to scan for a line, under its product's name. Printed whole, as it
 * is compared with the one on the carton.
 */
export function ProductCode({ code }: { code: string | null | undefined }) {
  if (!code) return null;
  return (
    <span className="block text-xs font-normal text-on-secondary [overflow-wrap:anywhere]">
      {code}
    </span>
  );
}
