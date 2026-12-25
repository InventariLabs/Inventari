// Partner types.
import type { components } from "./api-generated";

export type PartnerType =
  | "SUPPLIER"
  | "CUSTOMER"
  | "BOTH"
  | "SERVICE_PROVIDER"
  | "MANUFACTURER"
  | "EMPLOYEE";

export type PartnerAddress = components["schemas"]["PartnerAddress"];

/** A partner as the list answers it, with the collaboration counters that a
 *  detail response does not carry. */
export type Partner = components["schemas"]["PartnerListItem"];

export type PartnerCreate = components["schemas"]["PartnerCreate"];

export type PartnerUpdate = components["schemas"]["PartnerUpdate"];

export type PartnerListResponse =
  components["schemas"]["PaginatedResponse_PartnerListItem_"];

/** What one partner import did; `errors` names the row and the reason. */
export type PartnerImportResponse =
  components["schemas"]["PartnerImportResponse"];
