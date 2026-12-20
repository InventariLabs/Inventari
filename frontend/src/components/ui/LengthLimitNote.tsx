/** The line under a text field that stands at its `maxLength`. */
export function LengthLimitNote({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p
      id={id}
      role="status"
      data-field-note
      className="text-xs text-on-warning"
    >
      {text}
    </p>
  );
}
