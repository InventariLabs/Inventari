import type { ShortageEntry } from "@/modules/maker/types/maker";

interface ShortageErrorInfo {
  error: "shortage_blocked" | "shortage_warning" | "insufficient_stock";
  shortages: ShortageEntry[];
  /**
   * Whether the run was already short when created, as the server recorded it.
   * Undefined when an older backend omits it.
   */
  shortAtCreate?: boolean;
}

/**
 * The shortage payload of an API error, or null for any other shape. Maker
 * endpoints return 422 with `detail: {error, shortages}` for shortage_blocked /
 * shortage_warning (create) and insufficient_stock (complete).
 */
export function parseShortageError(err: unknown): ShortageErrorInfo | null {
  const axiosErr = err as {
    response?: {
      data?: {
        detail?: {
          error?: string;
          shortages?: unknown;
          short_at_create?: unknown;
        };
      };
    };
  };
  const detail = axiosErr.response?.data?.detail;
  if (
    detail &&
    typeof detail === "object" &&
    Array.isArray(detail.shortages) &&
    (detail.error === "shortage_blocked" ||
      detail.error === "shortage_warning" ||
      detail.error === "insufficient_stock")
  ) {
    return {
      error: detail.error,
      shortages: detail.shortages as ShortageEntry[],
      shortAtCreate:
        typeof detail.short_at_create === "boolean"
          ? detail.short_at_create
          : undefined,
    };
  }
  return null;
}

/** Shape of the `empty_bom` payload a maker 422 carries on complete. */
export interface EmptyBomErrorInfo {
  recipeId: string | null;
  recipeName: string | null;
}

/**
 * The `empty_bom` payload of an API error, if present: completing a run whose
 * formula lists no ingredients is refused, and the response names the formula.
 */
export function parseEmptyBomError(err: unknown): EmptyBomErrorInfo | null {
  const axiosErr = err as {
    response?: {
      data?: {
        detail?: {
          error?: string;
          recipe_id?: string | null;
          recipe_name?: string | null;
        };
      };
    };
  };
  const detail = axiosErr.response?.data?.detail;
  if (detail && typeof detail === "object" && detail.error === "empty_bom") {
    return {
      recipeId: detail.recipe_id ?? null,
      recipeName: detail.recipe_name ?? null,
    };
  }
  return null;
}
