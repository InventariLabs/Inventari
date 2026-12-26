import type { components } from "@/types/api-generated";
import { api } from "@/module-sdk";

/** One ZIP of everything the organization has, and how far it is. */
export type DataExport = components["schemas"]["DataExportResponse"];

export const dataExportApi = {
  /** The latest copy that can still be followed or downloaded. */
  latest: async (): Promise<DataExport | null> => {
    const response = await api.get<DataExport | null>(
      "/organizations/data-export",
    );
    return response.data;
  },

  start: async (): Promise<DataExport> => {
    const response = await api.post<DataExport>("/organizations/data-export");
    return response.data;
  },

  /** A plain link, so the browser writes the file to disk as it arrives
   * instead of the page holding all of it in memory. */
  fileUrl: (jobId: string): string =>
    api.getUri({ url: `/organizations/data-export/${jobId}/file` }),
};
