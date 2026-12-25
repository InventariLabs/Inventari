import { useQuery } from "@tanstack/react-query";
import type { ImportMapping } from "@/components/import/types";
import { queryKeys } from "@/hooks/queries/keys";
import { itemsApi, type ImportOverwriteChoices } from "@/lib/api/items";

interface Args {
  file: File;
  mapping: ImportMapping;
  countAsOne: boolean;
  /** Given in the overwrite mode: what that import would run with. */
  overwrite?: ImportOverwriteChoices;
  enabled: boolean;
}

/** What the sheet in the mapping step would do to stock already here. */
export function useImportCheck({
  file,
  mapping,
  countAsOne,
  overwrite,
  enabled,
}: Args) {
  return useQuery({
    queryKey: queryKeys.items.importCheck(
      `${file.name}:${file.size}:${file.lastModified}`,
      JSON.stringify(mapping),
      countAsOne,
      overwrite ? JSON.stringify(overwrite) : "",
    ),
    queryFn: () =>
      overwrite
        ? itemsApi.checkImport(file, mapping, countAsOne, overwrite)
        : itemsApi.checkImport(file, mapping, countAsOne),
    enabled,
    // The stock moves under the sheet: each visit to the step asks anew.
    gcTime: 0,
  });
}
