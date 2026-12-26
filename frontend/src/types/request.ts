/**
 * A request body as a caller writes it, with the named keys optional.
 *
 * Only for a body type that is also a response, where the contract keeps the
 * server's default and so the field required; leaving it out means "the
 * default" (or, on a PATCH, "unchanged"). A type used for requests alone has
 * these fields optional already (scripts/openapi-request-defaults.mjs).
 */
export type WithServerDefaults<T, K extends keyof T> = Omit<T, K> &
  Partial<Pick<T, K>>;
