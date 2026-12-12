import { useStoragesTree } from "@/hooks/queries/useStoragesTree";

/**
 * The location tree as a screen reads it: an active reader of the cache a
 * location write has to refresh, so a test can see the tree change without
 * remounting the screen that drew it.
 */
export function StoragesTreeProbe() {
  const { data } = useStoragesTree();
  return (
    <ul data-testid="storages-tree-probe">
      {(data ?? []).map((node) => (
        <li key={node.id}>{node.name}</li>
      ))}
    </ul>
  );
}
