import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Archive, EyeOff, MapPin, Plus, Settings } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";

interface StoragesEmptyStateProps {
  /** Whether the module-data policy is keeping locations off this list. */
  hasHidden: boolean;
  /** Opens the wizard on the "add the first location" path. */
  onAddFirst: () => void;
}

/**
 * The locations list with no rows. Having no locations and having only ones hidden as
 * module-owned read differently: "no storages defined" would look like lost data and
 * its create button would invite duplicates.
 *
 * Both link to the archived locations, since the tree with that link is not drawn
 * without a row.
 */
export function StoragesEmptyState({
  hasHidden,
  onAddFirst,
}: StoragesEmptyStateProps) {
  const { t } = useTranslation(["locations"]);
  const navigate = useNavigate();

  const archivedLink = (
    <Link
      to="/inventory/locations/archived"
      className="inline-flex min-h-touch items-center gap-1.5 px-1 text-sm text-on-muted hover:text-on"
    >
      <Archive size={14} aria-hidden="true" />
      {t("locations:tree.archivedLink")}
    </Link>
  );

  if (hasHidden) {
    return (
      <div className="flex flex-col items-center">
        <EmptyState
          icon={EyeOff}
          title={t("locations:hidden.title")}
          description={t("locations:hidden.description")}
          primaryAction={
            <Button
              onClick={() => navigate("/settings#module-data")}
              leftIcon={<Settings size={16} />}
            >
              {t("locations:hidden.openSettings")}
            </Button>
          }
        />
        {archivedLink}
      </div>
    );
  }

  return (
    <div className="py-20 flex flex-col items-center justify-center text-center max-w-sm mx-auto">
      <div className="w-20 h-20 rounded-2xl bg-primary-50 flex items-center justify-center mb-4 md:mb-6">
        <MapPin size={36} className="text-primary-400" />
      </div>
      <h2 className="text-base md:text-xl font-semibold text-on mb-2">
        {t("locations:empty.title")}
      </h2>
      <p className="text-on-secondary text-sm mb-5 md:mb-8">
        {t("locations:empty.subtitle")}
      </p>
      <Button
        onClick={onAddFirst}
        className="w-full"
        leftIcon={<Plus size={16} />}
      >
        {t("locations:empty.addFirst")}
      </Button>
      <div className="mt-4">{archivedLink}</div>
    </div>
  );
}
