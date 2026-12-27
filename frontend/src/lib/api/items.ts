import { prepareImageUpload } from "@/lib/imageUtils";
import i18next from "i18next";
import { ReadableError } from "@/lib/errors";
import { api, getEveryPage, type Page } from "./client";
import { ifMatch } from "./editVersion";
import { writeOnce } from "./idempotency";
import {
  IMAGE_UPLOAD_MAX_BYTES,
  assertFileSize,
  validateFileSize,
} from "@/utils/fileValidation";
import type { components } from "@/types/api-generated";
import type {
  ImportProgress,
  ImportRowError,
  ItemImportOutcome,
} from "@/components/import/types";
import type {
  ArchivedItemListResponse,
  AttentionCounts,
  Item,
  ItemAggregates,
  ItemCreate,
  ItemUpdate,
  ItemBulkUpdate,
  ItemImportResponse,
  ItemListResponse,
  ItemHistory,
  LowStockProduct,
  ProductLookupResult,
} from "@/types";
type SheetAnalysis = components["schemas"]["SheetAnalysisResponse"];
type ItemImportJob = components["schemas"]["ItemImportJobResponse"];
export type ItemImportCheck = components["schemas"]["ItemImportCheckResponse"];
export interface ImportOverwriteChoices {
  locationSlash: LocationSlash;
  createLocations: boolean;
  createCategories: boolean;
}
type ItemExportJob = components["schemas"]["ItemExportJobResponse"];
export type GrocyFileAnalysis = components["schemas"]["GrocyFileAnalysis"];

/** How long to wait between two looks at a job running in the background. */
const JOB_POLL_MS = 1500;

function waitForTheNextLook(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
}

/** Follows an import the server moved to the background until it ends, and
 * answers what the synchronous import would have.
 *
 * A failed job keeps the batches it had already committed, so the refusal says
 * how many rows it got through: rows read, failed and skipped ones included,
 * not rows imported. */
async function followImportJob(
  jobId: string,
  onProgress?: (progress: ImportProgress) => void,
): Promise<ItemImportResponse> {
  for (;;) {
    const { data: job } = await api.get<ItemImportJob>(
      `/items/import/jobs/${jobId}`,
    );
    if (job.status === "done" && job.result) return job.result;
    if (job.status === "failed") {
      const error = job.error ?? "";
      throw new ReadableError(
        (job.processed > 0
          ? i18next.t("common:import.jobFailedPartly", {
              error,
              done: job.processed,
              total: job.total,
            })
          : i18next.t("common:import.jobFailedNothing", { error })
        ).trim(),
      );
    }
    onProgress?.({ processed: job.processed, total: job.total });
    await waitForTheNextLook();
  }
}

/** How far an export running in the background has got, in whole percent. */
export interface ExportProgress {
  percent: number;
}

/** Follows an export the server moved to the background, then fetches the
 * workbook the short export would have answered with. Past a size, writing the
 * sheet takes longer than a phone or a proxy waits on one request. */
async function followExportJob(
  jobId: string,
  onProgress?: (progress: ExportProgress) => void,
): Promise<Blob> {
  for (;;) {
    const { data: job } = await api.get<ItemExportJob>(
      `/items/export/jobs/${jobId}`,
    );
    if (job.status === "done") {
      const file = await api.get<Blob>(`/items/export/jobs/${jobId}/file`, {
        responseType: "blob",
      });
      return file.data;
    }
    if (job.status === "failed") {
      throw new ReadableError(
        job.error || i18next.t("common:actions.exportError"),
      );
    }
    onProgress?.({
      percent:
        job.total > 0 ? Math.floor((job.processed / job.total) * 100) : 0,
    });
    await waitForTheNextLook();
  }
}

/** What an import does with a row whose Label Code is already taken. */
export type LabelMatchMode = "add" | "skip" | "overwrite";
/** How a "/" in a sheet's location cell reads. */
export type LocationSlash = "path" | "name";

export const itemsApi = {
  getAll: async (params?: {
    location_id?: string;
    /** With `location_id`: the places below it too, at any depth. */
    include_inside?: boolean;
    category_id?: string;
    context_tag?: string;
    exclude_module_contexts?: boolean;
    search?: string;
    expiring_days?: number;
    only_expired?: boolean;
    only_low_stock?: boolean;
    needs_attention?: boolean;
    /** Records with nothing left join the rows — see `ItemsParams`. */
    include_empty?: boolean;
    offset?: number;
    limit?: number;
    sort_by?: "created_at" | "name" | "quantity" | "expiry_date";
    sort_order?: "asc" | "desc";
    /** Comma-separated product template ids — see `ItemsParams`. */
    template_ids?: string;
    /** One row per product — see `ItemsParams`. */
    per_product?: boolean;
  }): Promise<ItemListResponse> => {
    const response = await api.get<ItemListResponse>("/items", { params });
    return response.data;
  },

  /** Every page of one place's search, as one answer, so that no match is lost
   * past the first page. */
  searchInside: async (params: {
    search: string;
    location_id: string;
  }): Promise<ItemListResponse> => {
    const items = await getEveryPage<Item>("/items", {
      ...params,
      include_inside: true,
    });
    return {
      items,
      total: items.length,
      limit: items.length,
      offset: 0,
      has_more: false,
      total_capped: false,
    };
  },

  /** Totals over the whole filtered set — the same params as `getAll`,
   * minus pagination and sorting. */
  getAggregates: async (params?: {
    location_id?: string;
    category_id?: string;
    context_tag?: string;
    exclude_module_contexts?: boolean;
    search?: string;
    expiring_days?: number;
    only_expired?: boolean;
    only_low_stock?: boolean;
    needs_attention?: boolean;
    include_empty?: boolean;
    template_ids?: string;
  }): Promise<ItemAggregates> => {
    const response = await api.get<ItemAggregates>("/items/aggregates", {
      params,
    });
    return response.data;
  },

  /** What needs attention: expired, expiring soon, short products. Uncapped,
   * and low stock counts products, not records. The dashboard heading and the
   * statistics health card both call it, so they show the same numbers. */
  getAttentionCounts: async (params?: {
    exclude_module_contexts?: boolean;
  }): Promise<AttentionCounts> => {
    const response = await api.get<AttentionCounts>("/items/attention-counts", {
      params,
    });
    return response.data;
  },

  /** The hundred emptiest short products, one row each.
   * `exclude_module_contexts` narrows them the way it narrows the attention
   * counts, so a heading and its rows agree. */
  getLowStockProducts: async (params?: {
    exclude_module_contexts?: boolean;
  }): Promise<LowStockProduct[]> => {
    const response = await api.get<Page<LowStockProduct>>("/stats/low-stock", {
      params: { ...params, limit: 100 },
    });
    return response.data.items;
  },

  /** Like every write here that changes stock, sent through `writeOnce`:
   * resent after a lost answer, it is answered instead of applied twice. */
  create: (data: ItemCreate): Promise<Item> =>
    writeOnce.post<Item>("/items", data),

  /** An archived product answers only with `includeArchived`: for a screen
   * whose card stays reachable (Equipment, linked from assignment history). */
  getById: async (
    id: string,
    options?: { includeArchived?: boolean },
  ): Promise<Item> => {
    const response = await api.get<Item>(`/items/${id}`, {
      params: options?.includeArchived ? { include_archived: true } : undefined,
    });
    return response.data;
  },

  /** `version` names the copy the edit was made on (see `ifMatch`). */
  update: async (
    id: string,
    data: ItemUpdate,
    version?: number,
  ): Promise<Item> => {
    const response = await api.put<Item>(
      `/items/${id}`,
      data,
      ifMatch(version),
    );
    return response.data;
  },

  delete: async (
    id: string,
    reason?: string,
    notes?: string,
  ): Promise<void> => {
    await api.delete(`/items/${id}`, {
      data: reason ? { reason, notes } : undefined,
    });
  },

  /** Adds `quantity` to the record's own, which the server reads under the
   * record's lock: two devices adding one each leave it two higher. */
  addQuantity: (id: string, quantity: number = 1): Promise<Item> =>
    writeOnce.patch<Item>(`/items/${id}/add`, { quantity }),

  consume: async (
    id: string,
    quantity: number = 1,
    reason: string = "USED",
    notes?: string,
    uomId?: string,
  ): Promise<Item> =>
    writeOnce.patch<Item>(`/items/${id}/consume`, {
      quantity,
      reason,
      notes,
      uom_id: uomId,
    }),

  /** Opens a package, or says how much of an open one is left. `left` absent
   * only marks the package as opened; 0 says it is finished. */
  openPartly: async (
    id: string,
    body: { left?: number; left_uom_id?: string; use_by?: string | null },
  ): Promise<Item> => writeOnce.post<Item>(`/items/${id}/use-partially`, body),

  /** Edits the use-by of an opened package; `null` clears it. */
  setUseBy: async (id: string, useBy: string | null): Promise<Item> => {
    const response = await api.put<Item>(`/items/${id}/use-by`, {
      use_by: useBy,
    });
    return response.data;
  },

  discard: async (
    id: string,
    quantity: number = 1,
    reason: string = "DISPOSED",
    notes?: string,
    uomId?: string,
  ): Promise<Item> =>
    writeOnce.patch<Item>(`/items/${id}/discard`, {
      quantity,
      reason,
      notes,
      uom_id: uomId,
    }),

  /** Move a record; *expiry_date* gives it a new date as it moves (into a
   * freezer, say), and left out keeps the one it has. */
  move: async (
    id: string,
    to_location_id: string,
    notes?: string,
    expiry_date?: string,
  ): Promise<Item> =>
    writeOnce.patch<Item>(`/items/${id}/move`, {
      to_location_id,
      notes,
      ...(expiry_date ? { expiry_date } : {}),
    }),

  getHistory: async (limit: number = 20): Promise<ItemHistory[]> => {
    const response = await api.get<{
      items: ItemHistory[];
      next_cursor: string | null;
      has_more: boolean;
    }>("/items/history", {
      params: { limit },
    });
    return response.data.items;
  },

  getItemHistory: async (itemId: string, limit = 50, cursor?: string) => {
    const response = await api.get<{
      items: ItemHistory[];
      next_cursor: string | null;
      has_more: boolean;
    }>(`/items/${itemId}/history`, {
      params: { limit, cursor },
    });
    return response.data;
  },

  search: async (query: string, limit = 5): Promise<Item[]> => {
    // The backend has no /items/search route; the list endpoint's `search`
    // matches name, barcode and template. Without `include_empty` it leaves
    // out a record used up to zero, which a search by name should still find.
    const response = await api.get<ItemListResponse>("/items", {
      params: { search: query, limit, include_empty: true },
    });
    return response.data.items;
  },

  bulkUpdate: async (data: ItemBulkUpdate): Promise<{ updated: number }> => {
    const response = await api.patch<{ updated: number }>("/items/bulk", data);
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
      "/items/import/analyze",
      formData,
    );
    return response.data;
  },

  /** What a sheet would do to stock already here; nothing is written. It
   * counts the rows an "add" import would count a second time and, with
   * `overwrite` (the choices an "overwrite" import would run with), names the
   * quantities that import would replace. */
  checkImport: async (
    file: File,
    mapping: unknown,
    countAsOne: boolean,
    overwrite?: ImportOverwriteChoices,
  ): Promise<ItemImportCheck> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("mapping_json", JSON.stringify(mapping));
    formData.append("count_as_one", String(countAsOne));
    formData.append("on_label_match", overwrite ? "overwrite" : "add");
    if (overwrite) {
      formData.append("location_slash", overwrite.locationSlash);
      formData.append(
        "create_missing_locations",
        String(overwrite.createLocations),
      );
      formData.append(
        "create_missing_categories",
        String(overwrite.createCategories),
      );
    }
    const response = await api.post<ItemImportCheck>(
      "/items/import/check",
      formData,
    );
    return response.data;
  },

  /** The two creation flags are separate because their permissions are:
   * `locations:write` and `categories:write`.
   * `onLabelMatch` decides what a row naming stock already here (by label
   * code, SKU, barcode, or without one its name and brand) does: write the
   * row onto that record ("overwrite", the default), leave it alone ("skip")
   * or add it anyway ("add").
   * `onProgress` is told how far a background import has got. */
  importItems: async (
    file: File,
    mapping: unknown,
    createLocations: boolean = true,
    createCategories: boolean = true,
    onLabelMatch: LabelMatchMode = "overwrite",
    onProgress?: (progress: ImportProgress) => void,
    reading: { locationSlash: LocationSlash; countAsOne: boolean } = {
      locationSlash: "path",
      countAsOne: false,
    },
  ): Promise<ItemImportOutcome> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("mapping_json", JSON.stringify(mapping));
    formData.append("location_slash", reading.locationSlash);
    formData.append("count_as_one", String(reading.countAsOne));
    formData.append("create_missing_locations", String(createLocations));
    formData.append("create_missing_categories", String(createCategories));
    formData.append("on_label_match", onLabelMatch);
    const response = await api.post<ItemImportResponse | ItemImportJob>(
      "/items/import",
      formData,
    );
    const outcome =
      response.status === 202
        ? await followImportJob((response.data as ItemImportJob).id, onProgress)
        : (response.data as ItemImportResponse);
    // The contract types `errors` as open dicts; the server builds
    // { row, error } objects, which the progress step renders.
    return outcome as ItemImportResponse & {
      errors: ImportRowError[];
    };
  },

  /** What Grocy's database file (`grocy.db`) holds, read before the move;
   * nothing is written. Grocy writes no export, so its file is the source. */
  analyzeGrocy: async (file: File): Promise<GrocyFileAnalysis> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<GrocyFileAnalysis>(
      "/items/import/grocy/analyze",
      formData,
    );
    return response.data;
  },

  /** Moves a Grocy household in. `categoryMatches` maps the Grocy groups the
   * screen recognised as categories already here (group → category id). A
   * large file runs in the background; `onProgress` hears how far it got. */
  importGrocy: async (
    file: File,
    categoryMatches: Record<string, string>,
    onProgress?: (progress: ImportProgress) => void,
  ): Promise<ItemImportOutcome> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("category_matches_json", JSON.stringify(categoryMatches));
    const response = await api.post<ItemImportResponse | ItemImportJob>(
      "/items/import/grocy",
      formData,
    );
    const outcome =
      response.status === 202
        ? await followImportJob((response.data as ItemImportJob).id, onProgress)
        : (response.data as ItemImportResponse);
    return outcome as ItemImportResponse & { errors: ImportRowError[] };
  },

  /** The rows the list shows for the same params: pass `getAggregates`'s to
   * export what is on screen. `location_usage: "any"` asks for every location,
   * for the backup export. A long sheet is written by a background job, and
   * `onProgress` hears how far it has got. */
  exportXlsx: async (
    params?: {
      location_id?: string;
      category_id?: string;
      context_tag?: string;
      exclude_module_contexts?: boolean;
      location_usage?: "any";
      search?: string;
      expiring_days?: number;
      only_expired?: boolean;
      only_low_stock?: boolean;
      needs_attention?: boolean;
      template_ids?: string;
    },
    onProgress?: (progress: ExportProgress) => void,
  ): Promise<Blob> => {
    // Read as bytes: the answer is the workbook or, past a size, the job's
    // JSON, and only its status tells which.
    const response = await api.get<ArrayBuffer>("/items/export/xlsx", {
      params,
      responseType: "arraybuffer",
    });
    if (response.status !== 202) {
      return new Blob([response.data], {
        type: String(response.headers["content-type"] ?? ""),
      });
    }
    const job = JSON.parse(
      new TextDecoder().decode(response.data),
    ) as ItemExportJob;
    return followExportJob(job.id, onProgress);
  },

  lookup: async (barcode: string): Promise<ProductLookupResult | null> => {
    try {
      const response = await api.get<ProductLookupResult>(
        `/items/lookup/${barcode}`,
      );
      return response.data;
    } catch {
      return null;
    }
  },

  uploadImage: async (
    id: string,
    file: File,
  ): Promise<{ image_url: string }> => {
    const image = await prepareImageUpload(file);
    assertFileSize(image, IMAGE_UPLOAD_MAX_BYTES);
    const form = new FormData();
    form.append("image", image);
    const response = await api.post<{ image_url: string }>(
      `/items/${id}/image`,
      form,
    );
    return response.data;
  },

  deleteImage: async (id: string): Promise<void> => {
    await api.delete(`/items/${id}/image`);
  },

  getArchived: async (params?: {
    context_tag?: string;
    exclude_module_contexts?: boolean;
    // Everything one module counts as its own: the category it claims plus the
    // records saved without one, which context_tag alone would lose.
    module_scope?: string;
    // The previous page's `next_cursor`: a deep page costs what the first does.
    cursor?: string;
    limit?: number;
    search?: string;
  }): Promise<ArchivedItemListResponse> => {
    const response = await api.get<ArchivedItemListResponse>(
      "/items/archived",
      {
        params,
      },
    );
    return response.data;
  },

  restore: async (id: string): Promise<Item> => {
    const response = await api.post<Item>(`/items/${id}/restore`);
    return response.data;
  },

  purge: async (id: string, reason?: string): Promise<void> => {
    const params = reason ? { reason } : undefined;
    await api.delete(`/items/${id}/purge`, { params });
  },
};
