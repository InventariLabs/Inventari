import { api } from "@/lib/api/client";
import { assertFileSize } from "@/utils/fileValidation";
import type { VisionExtractResult } from "@/types";

/**
 * Image recognition. A Core subsystem (docs/subsystems/VISION_AI.md), so a
 * module can scan a photo without reaching into another module.
 */
export const visionApi = {
  extract: async (
    files: File[],
    // What the label was printed for. Decides which modules add fields to the
    // reading: an asset sticker is never asked about a nutrition table.
    context_tag?: string,
  ): Promise<VisionExtractResult> => {
    for (const f of files) {
      assertFileSize(f);
    }
    const formData = new FormData();
    files.forEach((file) => formData.append("images", file));
    if (context_tag) formData.append("context_tag", context_tag);
    const response = await api.post<VisionExtractResult>(
      "/vision/extract",
      formData,
    );
    return response.data;
  },

  extractNutrition: async (file: File): Promise<Record<string, unknown>> => {
    assertFileSize(file);
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post("/vision/extract-nutrition", formData, {});
    return response.data;
  },
};
