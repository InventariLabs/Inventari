/**
 * A document's reference is free text a person types, unless another module
 * wrote it as `prefix:<id>`: a stock take, a recipe, an MCP server (an agent's
 * correction) or a picking session (older issues; no page). Those become words,
 * with a link where a page exists and its module is on. Only a known prefix
 * followed by an id counts. A sales order writes its own number and names
 * itself in module data.
 */

import { useEnabledModulesOptional } from "@/contexts/ModulesContext";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ReferenceSource {
  /** The words that name the source, an i18n key. */
  labelKey: string;
  /** The page for it, or null when no screen opens one. */
  path: string | null;
  /** The module that has to be switched on for the page. */
  module: string;
}

const SOURCES: Record<string, (id: string) => ReferenceSource> = {
  stock_take: (id) => ({
    labelKey: "warehouse:references.stockTake",
    path: `/inventory/stock-takes/${id}/report`,
    module: "stock_takes",
  }),
  recipe: (id) => ({
    labelKey: "warehouse:references.recipeProduction",
    path: `/recipes/${id}`,
    module: "recipes",
  }),
  // A picking session has no page.
  picking: () => ({
    labelKey: "warehouse:references.recipeProduction",
    path: null,
    module: "recipes",
  }),
  // The MCP server has a settings page, none for one call.
  mcp: () => ({
    labelKey: "warehouse:references.mcpServer",
    path: null,
    module: "mcp_server",
  }),
};

/** A reference as a screen shows it: the words, and a page when there is one. */
export interface ReadReference {
  /** The i18n key naming another module's source, or null for typed text. */
  labelKey: string | null;
  /** The reference itself, for typed text. */
  text: string;
  path: string | null;
}

function sourceOf(reference: string): ReferenceSource | null {
  const colon = reference.indexOf(":");
  const source = colon > 0 ? SOURCES[reference.slice(0, colon)] : undefined;
  const id = reference.slice(colon + 1);
  return source && UUID.test(id) ? source(id) : null;
}

/** The sales order whose number the reference is, when one wrote it. */
function salesOrderOf(
  reference: string,
  metaData: Record<string, Record<string, unknown>> | null | undefined,
): string | null {
  const sales = metaData?.sales;
  const id = sales?.order_id;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  return sales?.number === reference ? `/sales/orders/${id}` : null;
}

/**
 * Reads a reference: another module's as words (with its page while the module
 * is on), else as typed. Shared so the document page and register agree.
 */
export function useDocumentReference(): (
  reference: string,
  metaData?: Record<string, Record<string, unknown>> | null,
) => ReadReference {
  // The words need no module; only the page does.
  const enabledModules = useEnabledModulesOptional();
  return (reference, metaData) => {
    const source = sourceOf(reference);
    if (!source) {
      const order = enabledModules.includes("sales")
        ? salesOrderOf(reference, metaData)
        : null;
      return { labelKey: null, text: reference, path: order };
    }
    return {
      labelKey: source.labelKey,
      text: reference,
      path: enabledModules.includes(source.module) ? source.path : null,
    };
  };
}
