/**
 * The answer to a refused scan, beside the scanned field. A toast is gone in
 * seconds, while the worker still looks at the viewfinder; this stays until the
 * next scan answers or a line is counted.
 */
export default function ScanRefusal({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="rounded-lg bg-red-50 px-3 py-2 text-sm text-on-danger"
    >
      {message}
    </p>
  );
}
