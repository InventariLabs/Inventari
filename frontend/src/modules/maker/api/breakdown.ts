import { api } from "@/lib/api/client";
import type { CostBreakdownResponse } from "@/modules/maker/types/maker";

export const breakdownApi = {
  forTemplate: async (
    templateId: string,
    qty: string,
    recipeId?: string | null,
    /** A draft run from ingredients, costed from what it states. */
    orderId?: string,
  ): Promise<CostBreakdownResponse> => {
    const response = await api.get<CostBreakdownResponse>(
      `/maker/breakdown/${templateId}`,
      {
        params: {
          qty,
          ...(recipeId && { recipe_id: recipeId }),
          ...(orderId && { order_id: orderId }),
        },
      },
    );
    return response.data;
  },
};
