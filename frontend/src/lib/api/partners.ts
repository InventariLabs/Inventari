import { api } from "./client";
import { assertFileSize, validateFileSize } from "@/utils/fileValidation";
import type { components } from "@/types/api-generated";
import type {
  ImportRowError,
  PartnerImportOutcome,
} from "@/components/import/types";
import type {
  Partner,
  PartnerCreate,
  PartnerImportResponse,
  PartnerUpdate,
  PartnerListResponse,
  SavedPartner,
} from "@/types";
type SheetAnalysis = components["schemas"]["SheetAnalysisResponse"];
/** What stands at a partner's places, per product, in quantity and value. */
export type PartnerStock = components["schemas"]["PartnerStock"];

export interface PartnersListParams {
  search?: string;
  type?: string;
  types?: string[];
  is_active?: boolean;
  limit?: number;
  offset?: number;
  sort_by?: "name" | "created_at" | "type";
  sort_order?: "asc" | "desc";
}

export const partnersApi = {
  list: async (params?: PartnersListParams): Promise<PartnerListResponse> => {
    const response = await api.get<PartnerListResponse>("/partners", {
      params,
      // `types` is a repeatable query parameter (?types=A&types=B); axios
      // would otherwise serialize arrays as types[]=A&types[]=B.
      paramsSerializer: {
        indexes: null,
      },
    });
    return response.data;
  },

  getById: async (id: string): Promise<Partner> => {
    const response = await api.get<Partner>(`/partners/${id}`);
    return response.data;
  },

  getStock: async (id: string): Promise<PartnerStock> => {
    const response = await api.get<PartnerStock>(`/partners/${id}/stock`);
    return response.data;
  },

  create: async (data: PartnerCreate): Promise<SavedPartner> => {
    const response = await api.post<SavedPartner>("/partners", data);
    return response.data;
  },

  update: async (id: string, data: PartnerUpdate): Promise<SavedPartner> => {
    const response = await api.put<SavedPartner>(`/partners/${id}`, data);
    return response.data;
  },

  deactivate: async (id: string): Promise<SavedPartner> => {
    const response = await api.patch<SavedPartner>(
      `/partners/${id}/deactivate`,
    );
    return response.data;
  },

  activate: async (id: string): Promise<SavedPartner> => {
    const response = await api.patch<SavedPartner>(`/partners/${id}/activate`);
    return response.data;
  },

  analyzeImport: async (file: File): Promise<SheetAnalysis> => {
    if (!validateFileSize(file))
      return {
        headers: [],
        preview_rows: [],
        preview_rows_as_written: [],
        total_rows: 0,
        filled_counts: {},
        preview_not_numbers: {},
      };
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<SheetAnalysis>(
      "/partners/import/analyze",
      formData,
    );
    return response.data;
  },

  importPartners: async (
    file: File,
    mapping: unknown,
    defaultType: string,
  ): Promise<PartnerImportOutcome> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("mapping_json", JSON.stringify(mapping));
    formData.append("default_type", defaultType);
    const response = await api.post<PartnerImportResponse>(
      "/partners/import",
      formData,
    );
    // The contract types `errors` as open dicts; the server builds
    // { row, error } objects, which the progress step renders.
    return response.data as PartnerImportResponse & {
      errors: ImportRowError[];
    };
  },
};
