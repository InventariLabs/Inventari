import type { components } from "@/types/api-generated";
import { api } from "@/lib/api/client";

export type InspectionTerm = components["schemas"]["InspectionTerm"];
export type InspectionTermPage = components["schemas"]["InspectionTermPage"];
export type InspectionPlan = components["schemas"]["InspectionPlanRow"];
export type InspectionPlanPage =
  components["schemas"]["PaginatedResponse_InspectionPlanRow_"];
export type InspectionPlanInput = components["schemas"]["InspectionPlanInput"];
export type InspectionRecordResult =
  components["schemas"]["InspectionRecordResult"];
export type InspectionResult =
  components["schemas"]["Body_record_inspection_api_v1_equipment_inspections_records_post"]["result"];
export type InspectionBucket = "overdue" | "soon" | "later";

export interface InspectionTermQuery {
  search?: string;
  category_id?: string;
  item_id?: string | readonly string[];
  bucket?: InspectionBucket;
  limit?: number;
  offset?: number;
}

export interface InspectionPlanQuery {
  search?: string;
  category_id?: string;
  limit?: number;
  offset?: number;
}

/** One filled-in form: a single visit covering one term or several. */
export interface InspectionRecordForm {
  entries: readonly { plan_id: string; item_id: string }[];
  result: InspectionResult;
  performed_at: string;
  /** Sent again with a retry, so no term is recorded twice. */
  record_key: string;
  cost?: string;
  currency?: string;
  performed_by?: string;
  note?: string;
  file?: File;
}

function formData({ entries, file, ...fields }: InspectionRecordForm) {
  const form = new FormData();
  for (const entry of entries) {
    form.append("entries", `${entry.plan_id}:${entry.item_id}`);
  }
  for (const [name, value] of Object.entries(fields)) {
    if (value) form.append(name, value);
  }
  if (file) form.append("file", file);
  return form;
}

export const equipmentInspectionsApi = {
  listTerms: async (
    params: InspectionTermQuery,
  ): Promise<InspectionTermPage> => {
    const response = await api.get<InspectionTermPage>(
      "/equipment/inspections/terms",
      { params, paramsSerializer: { indexes: null } },
    );
    return response.data;
  },

  listPlans: async (
    params: InspectionPlanQuery,
  ): Promise<InspectionPlanPage> => {
    const response = await api.get<InspectionPlanPage>(
      "/equipment/inspections/plans",
      { params },
    );
    return response.data;
  },

  createPlan: async (data: InspectionPlanInput): Promise<InspectionPlan> => {
    const response = await api.post<InspectionPlan>(
      "/equipment/inspections/plans",
      data,
    );
    return response.data;
  },

  updatePlan: async (
    planId: string,
    data: InspectionPlanInput,
  ): Promise<InspectionPlan> => {
    const response = await api.put<InspectionPlan>(
      `/equipment/inspections/plans/${planId}`,
      data,
    );
    return response.data;
  },

  record: async (
    data: InspectionRecordForm,
  ): Promise<InspectionRecordResult> => {
    const response = await api.post<InspectionRecordResult>(
      "/equipment/inspections/records",
      formData(data),
    );
    return response.data;
  },
};
