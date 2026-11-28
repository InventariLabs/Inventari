import type { Organization } from "@/types";

/**
 * An organization as `GET /organizations/my` answers with it, with every field
 * the contract requires.
 */
export function buildOrganization(
  overrides: Partial<Organization> = {},
): Organization {
  return {
    id: "org-1",
    name: "Test organization",
    currency: "EUR",
    timezone: "UTC",
    created_at: "2026-01-01T00:00:00Z",
    can_send_email: false,
    ...overrides,
  };
}
