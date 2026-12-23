import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { usePermissionGroupLabel } from "@/modules/shared/hooks/permissionGroupLabel";
import {
  matchPermissions,
  type ListedPermission,
  type PermissionGroup,
} from "@/modules/shared/lib/permissionGroups";
import { PermissionGroupSection } from "./PermissionGroupSection";

interface PermissionGroupListProps {
  groups: PermissionGroup[];
  granted: ReadonlySet<string>;
  readOnly?: boolean;
  onToggle: (key: string) => void;
  onToggleAll: (keys: string[], next: boolean) => void;
  labelOf: (permission: ListedPermission) => string;
  descriptionOf?: (permission: ListedPermission) => string | null;
  /** Notices about the selection, shown between the search and the sections. */
  children?: ReactNode;
}

/** Permissions to tick, one section per module, with a search over all of them. */
export function PermissionGroupList({
  groups,
  granted,
  readOnly = false,
  onToggle,
  onToggleAll,
  labelOf,
  descriptionOf,
  children,
}: PermissionGroupListProps) {
  const { t } = useTranslation("common");
  const groupLabel = usePermissionGroupLabel();
  const [search, setSearch] = useState("");
  // Collapsed unless something is granted there at the start. Opening the list
  // should show what is held, not ten headings the reader has to open one by
  // one — and the per-group count says what is behind the ones that stay shut.
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () =>
      new Set(
        groups
          .filter((g) => !g.permissions.some((p) => granted.has(p.key)))
          .map((g) => g.id),
      ),
  );

  const sections = groups
    .map((group) => {
      const label = groupLabel(group);
      return {
        group,
        label,
        visible: matchPermissions(group.permissions, search, labelOf, label),
      };
    })
    .filter(({ visible }) => visible.length > 0);

  function toggleExpanded(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-3">
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        // The list sits inside forms: Enter ends the search, it saves nothing.
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        placeholder={t("settings.rbac.searchPermissions")}
        leftIcon={<Search size={16} />}
        aria-label={t("settings.rbac.searchPermissions")}
      />

      {children}

      {sections.map(({ group, label, visible }) => (
        <PermissionGroupSection
          key={group.id}
          // While a search narrows the section, its count and its header box
          // cover the rows on screen: a tick never grants an unseen one.
          group={{ ...group, permissions: visible }}
          label={label}
          granted={granted}
          readOnly={readOnly}
          // Whoever searches has named the thing they want, so every section
          // that still has a match is open.
          expanded={!collapsed.has(group.id) || search.trim().length > 0}
          onToggleExpanded={() => toggleExpanded(group.id)}
          onToggle={onToggle}
          onToggleAll={onToggleAll}
          labelOf={labelOf}
          descriptionOf={descriptionOf}
          countLabel={(held, total) =>
            t("settings.rbac.groupCount", { held, total })
          }
        />
      ))}

      {sections.length === 0 && (
        <div role="status">
          <EmptyState
            variant="compact"
            icon={Search}
            title={t("combobox.noResults", { query: search.trim() })}
          />
        </div>
      )}
    </div>
  );
}
