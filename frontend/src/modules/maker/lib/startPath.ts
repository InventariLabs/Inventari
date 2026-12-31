/** What the page that starts making something can be opened for. */
export interface StartLink {
  product?: string;
  recipe?: string;
  quantity?: string;
  /** A finished run to make again. */
  again?: string;
  /** Proposes a later day, so the run is kept as a plan. */
  plan?: boolean;
}

/** The address of the page that starts making something. */
export function startPath({ plan, ...named }: StartLink = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(named)) {
    if (value) params.set(key, value);
  }
  if (plan) params.set("plan", "1");
  const query = params.toString();
  return `/maker/production/new${query ? `?${query}` : ""}`;
}
