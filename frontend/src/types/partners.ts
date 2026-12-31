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

/** A partner as a write answers it, without the collaboration counters. */
export type SavedPartner = components["schemas"]["PartnerSchema"];

/** A partner as the list and the detail read answer it, with the collaboration
 *  counters. */
export type Partner = components["schemas"]["PartnerListItem"];

export type PartnerCreate = components["schemas"]["PartnerCreate"];

export type PartnerUpdate = components["schemas"]["PartnerUpdate"];

export type PartnerListResponse =
  components["schemas"]["PaginatedResponse_PartnerListItem_"];

/** What one partner import did; `errors` names the row and the reason. */
export type PartnerImportResponse =
  components["schemas"]["PartnerImportResponse"];
