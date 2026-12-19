/** Days to pay as the order and terms forms read it. */
export function termsDaysOf(text: string): {
  value: number | null;
  valid: boolean;
} {
  const trimmed = text.trim();
  if (!trimmed) return { value: null, valid: true };
  const value = Number(trimmed);
  const valid = Number.isInteger(value) && value >= 0 && value <= 365;
  return { value: valid ? value : null, valid };
}
