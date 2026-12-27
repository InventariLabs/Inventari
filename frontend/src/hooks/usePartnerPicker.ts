import { useState } from "react";
import { useDebounce } from "@/hooks/useDebounce";
import { usePartner, usePartners } from "@/hooks/usePartners";
import type { PartnerType } from "@/types";

/** Rows one lookup returns — enough to read, the search narrows the rest. */
const PICKER_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

export interface PartnerOption {
  id: string;
  name: string;
}

/** Whether the chosen partner is one the picker offers; `undefined` while unknown. */
function isOffered({
  selectedId,
  onPage,
  selected,
  failed,
  types,
}: {
  selectedId?: string;
  onPage: boolean;
  selected?: { is_active: boolean; type: string };
  failed: boolean;
  types: readonly PartnerType[];
}): boolean | undefined {
  if (!selectedId) return undefined;
  if (onPage) return true;
  if (selected) {
    return selected.is_active && types.includes(selected.type as PartnerType);
  }
  return failed ? false : undefined;
}

/**
 * A failed list must not read as "no partners". `failure` is in the shape
 * `SearchableCombobox` takes.
 */
function listFailure(query: {
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}) {
  const retry = () => void query.refetch();
  return {
    error: query.isError ? query.error : null,
    retry,
    failure: query.isError ? { error: query.error, onRetry: retry } : null,
  };
}

/**
 * The partner field of a document or order: active partners of the role set,
 * searched on the server by name, tax ID or code, one page at a time. The chosen
 * one is read by id; `selectedOffered` says whether role and active flag still
 * allow it, `undefined` while unknown.
 */
export function usePartnerPicker(
  types: readonly PartnerType[],
  selectedId?: string,
  /**
   * Name the chosen partner even outside the role set: a saved record must say
   * who it is for (a delivery return is a receipt with a customer).
   */
  keepSelected = false,
) {
  const [search, setSearch] = useState("");
  const typed = search.trim();
  const debounced = useDebounce(typed, SEARCH_DEBOUNCE_MS);
  const listQuery = usePartners({
    types: [...types],
    is_active: true,
    search: debounced || undefined,
    limit: PICKER_PAGE_SIZE,
  });
  const listed = listQuery.data?.items;
  const onPage = listed?.some((p) => p.id === selectedId) ?? false;
  const selectedQuery = usePartner(onPage ? null : selectedId);
  const selected = selectedQuery.data;

  // Remember the picked partner's name so the field has it between the panel
  // closing and the by-id read landing.
  const [remembered, setRemembered] = useState<PartnerOption | null>(null);
  const seen = listed?.find((p) => p.id === selectedId) ?? selected;
  if (seen && (remembered?.id !== seen.id || remembered.name !== seen.name)) {
    setRemembered({ id: seen.id, name: seen.name });
  }
  const named = remembered?.id === selectedId ? remembered : undefined;

  const selectedOffered = isOffered({
    selectedId,
    onPage,
    selected,
    failed: selectedQuery.isError,
    types,
  });

  const options: PartnerOption[] = listed ?? [];
  // The chosen partner leads the list while nothing is typed, so the field
  // can name it. Under a typed query it would be an answer to nothing.
  const pinned =
    !onPage && !search && (keepSelected || selectedOffered !== false)
      ? (selected ?? named)
      : undefined;

  return {
    options: pinned ? [pinned, ...options] : options,
    selectedType: seen?.type as PartnerType | undefined,
    setSearch,
    // Typed text the server has not been asked about yet is also "on its
    // way": the rows on screen answer the previous query.
    loading: listQuery.isLoading || typed !== debounced,
    ...listFailure(listQuery),
    selectedOffered,
  };
}
