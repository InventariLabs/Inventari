import type { StorageLocationNode } from "@/types";

/**
 * Flat questions (which locations exist, where one stands, what hangs below another)
 * answered over the backend's nested location tree (ADR-018).
 */

/** Every node of the tree, depth first — roots and everything below. */
function flattenTree(nodes: StorageLocationNode[]): StorageLocationNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.children ?? [])]);
}

/** The node an address names, wherever in the tree it stands. */
export function findNode(
  nodes: StorageLocationNode[],
  id: string | undefined,
): StorageLocationNode | undefined {
  if (!id) return undefined;
  return flattenTree(nodes).find((node) => node.id === id);
}

/** Every id standing below *id* — the subtree, excluding the node itself. */
export function descendantIdsOf(
  nodes: StorageLocationNode[],
  id: string,
): Set<string> {
  const node = findNode(nodes, id);
  return new Set(flattenTree(node?.children ?? []).map((child) => child.id));
}
