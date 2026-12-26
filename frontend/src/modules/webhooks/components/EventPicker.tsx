import React, { useId, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { QueryFailure } from "@/components/ui/QueryResult";
import { FIELD_LABEL_CLASS, RequiredStar } from "@/components/ui/fieldLabel";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import { useWebhookAvailableEvents } from "@/modules/webhooks/hooks/useWebhooks";
import type { WebhookAvailableEvent } from "@/modules/webhooks/types/webhooks";

/** The name prefixes with a heading of their own, and the key of that heading.
 *  check-i18n-keys reads every value here as a used key. */
const GROUP_HEADINGS: Record<string, string> = {
  item: "form.eventGroup.item",
  category: "form.eventGroup.category",
  location: "form.eventGroup.location",
  label: "form.eventGroup.label",
  document: "form.eventGroup.document",
  equipment: "form.eventGroup.equipment",
  partner: "form.eventGroup.partner",
  purchase_order: "form.eventGroup.purchaseOrder",
  receipt: "form.eventGroup.purchaseOrder",
  recipe: "form.eventGroup.recipe",
  rentals: "form.eventGroup.rentals",
  organization: "form.eventGroup.organization",
  user: "form.eventGroup.user",
  module: "form.eventGroup.module",
};

/** The group of the events a stock level is followed by. It leads the list. */
const STOCK_GROUP = GROUP_HEADINGS.item;

/** The events a change of quantity arrives as, by its direction. */
const STOCK_ADDED = "item.created, item.updated";
const STOCK_REMOVED = "item.used, item.disposed, item.updated, item.deleted";

interface EventGroup {
  id: string;
  label: string;
  events: WebhookAvailableEvent[];
}

/**
 * Events under the thing they are about. A prefix without a heading of its own
 * belongs to the module that registered the event, and goes under its name.
 */
function useEventGroups() {
  const { t } = useTranslation("webhooks");
  const moduleLabels = useModuleLabels();
  return (events: WebhookAvailableEvent[]): EventGroup[] => {
    const groups = new Map<string, EventGroup>();
    for (const event of events) {
      const prefix = event.event_type.split(".")[0];
      const heading = GROUP_HEADINGS[prefix];
      const owner = event.source_module ?? prefix;
      const id = heading ?? owner;
      const group = groups.get(id) ?? {
        id,
        label: heading
          ? t(GROUP_HEADINGS[prefix])
          : moduleLabels({
              name: owner,
              display_name: owner,
              description: "",
            }).name,
        events: [],
      };
      group.events.push(event);
      groups.set(id, group);
    }
    return [...groups.values()].sort(
      (a, b) =>
        Number(b.id === STOCK_GROUP) - Number(a.id === STOCK_GROUP) ||
        a.label.localeCompare(b.label),
    );
  };
}

/**
 * The subscriptions missing from the catalogue, kept fixable.
 *
 * Saving one answers 422 with its name, and the list below renders the
 * catalogue alone. Rendering the name here, ticked, is what lets the
 * administrator remove it.
 */
function WithdrawnEvents({
  events,
  onToggle,
}: {
  events: string[];
  onToggle: (value: string) => void;
}) {
  const { t } = useTranslation("webhooks");
  if (events.length === 0) return null;
  return (
    <div className="mb-1 space-y-1 border-b border-border pb-2">
      <p className="px-2 text-xs font-medium text-on-warning">
        {t("form.withdrawnEvents")}
      </p>
      <p className="px-2 text-xs text-on-muted">
        {t("form.withdrawnEventsHint")}
      </p>
      {events.map((value) => (
        <label
          key={value}
          className="flex min-h-touch items-center gap-2 cursor-pointer hover:bg-surface px-2 py-1 rounded md:min-h-0"
        >
          <Checkbox checked onChange={() => onToggle(value)} />
          <span className="text-xs font-mono text-on-warning">{value}</span>
        </label>
      ))}
    </div>
  );
}

/** One subscribable event: its translated sentence, its name, and whether it needs a module. */
function EventRow({
  event,
  checked,
  onToggle,
}: {
  event: WebhookAvailableEvent;
  checked: boolean;
  onToggle: (value: string) => void;
}) {
  const { t } = useTranslation("webhooks");
  const moduleLabels = useModuleLabels();
  return (
    <label className="flex min-h-touch items-start gap-2 cursor-pointer hover:bg-surface px-2 py-1 rounded md:min-h-0">
      <Checkbox
        className="mt-0.5 shrink-0"
        checked={checked}
        onChange={() => onToggle(event.event_type)}
      />
      <span className="min-w-0">
        {/* The sentence comes from the module that registered the event, in
            the language of the request. The name under it is what arrives in
            the payload. */}
        <span className="block text-sm text-on">{event.description}</span>
        <span className="block break-all text-xs font-mono text-on-muted">
          {event.event_type}
        </span>
        {!event.available && event.source_module && (
          <span className="inline-block text-[10px] text-on-muted border border-border rounded px-1.5 py-0.5">
            {t("form.eventNeedsModule", {
              module: moduleLabels({
                name: event.source_module,
                display_name: event.source_module,
                description: "",
              }).name,
            })}
          </span>
        )}
      </span>
    </label>
  );
}

/** A heading and its events; the stock group also says which of them to pick. */
function GroupOfEvents({
  group,
  selected,
  onToggle,
}: {
  group: EventGroup;
  selected: string[];
  onToggle: (value: string) => void;
}) {
  const { t } = useTranslation("webhooks");
  const headingId = useId();
  return (
    <div role="group" aria-labelledby={headingId} className="space-y-1">
      <p id={headingId} className="px-2 pt-2 text-xs font-medium text-on">
        {group.label}
      </p>
      {group.id === STOCK_GROUP && (
        <p className="flex items-start gap-1.5 px-2 text-xs text-on-warning">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {t("form.stockHint", {
            added: STOCK_ADDED,
            removed: STOCK_REMOVED,
          })}
        </p>
      )}
      {group.events.map((event) => (
        <EventRow
          key={event.event_type}
          event={event}
          checked={selected.includes(event.event_type)}
          onToggle={onToggle}
        />
      ))}
    </div>
  );
}

/** The events of modules this organization has not enabled, apart from the ones that can fire. */
function NeedModuleEvents({ children }: { children: React.ReactNode[] }) {
  const { t } = useTranslation("webhooks");
  if (children.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("form.eventsNeedModulesGroup")}
      className="mt-2 space-y-1 border-t border-border pt-2"
    >
      <p className="px-2 text-xs font-medium text-on-muted">
        {t("form.eventsNeedModulesGroup")}
      </p>
      {children}
    </div>
  );
}

/** Events that can fire now, apart from those of modules the organization has not enabled. */
function splitByModule(events: WebhookAvailableEvent[]) {
  const needsModule = (ev: WebhookAvailableEvent) =>
    !ev.available && Boolean(ev.source_module);
  return {
    ready: events.filter((ev) => !needsModule(ev)),
    needModule: events.filter(needsModule),
  };
}

/** The events a webhook subscribes to: grouped, searchable, and tickable. */
export function EventPicker({
  selected,
  onToggle,
  describedBy,
}: {
  selected: string[];
  onToggle: (value: string) => void;
  /** The note saying the choice is still missing, while it is. */
  describedBy?: string;
}) {
  const { t } = useTranslation("webhooks");
  const labelId = useId();
  const [search, setSearch] = useState("");
  const groupEvents = useEventGroups();
  const {
    data: availableEvents = [],
    isPending: eventsLoading,
    isError: eventsFailed,
    error: eventsError,
    refetch: refetchEvents,
  } = useWebhookAvailableEvents();

  // Only once the catalogue has arrived: during the first fetch every
  // selection would look withdrawn.
  const withdrawnEvents =
    !eventsLoading && !eventsFailed
      ? selected.filter(
          (value) => !availableEvents.some((ev) => ev.event_type === value),
        )
      : [];

  // A word matches the sentence, the name the payload carries, or the heading.
  const needle = search.trim().toLocaleLowerCase();
  const matching = groupEvents(availableEvents).flatMap((group) =>
    group.events.filter((ev) =>
      [ev.description, ev.event_type, group.label].some((text) =>
        text.toLocaleLowerCase().includes(needle),
      ),
    ),
  );
  const { ready, needModule } = splitByModule(matching);

  const groupList = (events: WebhookAvailableEvent[]) =>
    groupEvents(events).map((group) => (
      <GroupOfEvents
        key={group.id}
        group={group}
        selected={selected}
        onToggle={onToggle}
      />
    ));

  return (
    <div className="space-y-1.5">
      <p id={labelId} className={FIELD_LABEL_CLASS}>
        {t("form.eventTypes")}
        <RequiredStar />
        {selected.length > 0 && (
          <span className="ml-2 normal-case text-on-primary">
            {t("form.eventsSelected", { count: selected.length })}
          </span>
        )}
      </p>
      {availableEvents.length > 0 && (
        <Input
          leftIcon={<Search size={16} />}
          aria-label={t("form.eventSearch")}
          placeholder={t("form.eventSearch")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          // Enter in a field submits the form around it; a search is not a save.
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      )}
      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        className="border border-border rounded-lg p-3 space-y-1"
      >
        {/* "No event types" and "the list did not arrive" send the reader
            different places: the first to an administrator, the second back
            to this button. */}
        {eventsFailed ? (
          <QueryFailure error={eventsError} onRetry={() => refetchEvents()} />
        ) : (
          availableEvents.length === 0 && (
            <p className="text-sm text-on-muted">
              {t("form.eventTypesPlaceholder")}
            </p>
          )
        )}
        <WithdrawnEvents events={withdrawnEvents} onToggle={onToggle} />
        {availableEvents.length > 0 && matching.length === 0 && (
          <p role="status" className="text-sm text-on-muted">
            {t("form.eventNoMatch")}
          </p>
        )}
        {groupList(ready)}
        {/* Events of modules this organization has not enabled would fire
            nothing; they stay subscribable, but apart from the ones that do. */}
        <NeedModuleEvents>{groupList(needModule)}</NeedModuleEvents>
      </div>
    </div>
  );
}
