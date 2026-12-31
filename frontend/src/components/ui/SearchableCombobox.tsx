import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Check, Plus, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useFocusOnMount } from "@/hooks/useFocusOnMount";
import { Badge } from "./Badge";
import { DynamicIcon } from "./DynamicIcon";
import { InlineQueryError } from "./QueryResult";
import { Sheet, type SheetZTier } from "./Sheet";
import { FIELD_LABEL_CLASS, RequiredStar } from "./fieldLabel";

const LAYER_TO_CLASS: Record<SheetZTier, string> = {
  modal: "z-[var(--z-modal)]",
  "modal-nested": "z-[var(--z-modal-nested)]",
  confirm: "z-[var(--z-confirm)]",
  fullscreen: "z-[var(--z-fullscreen)]",
};

interface ComboboxOption {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  /** Optional breadcrumb path shown under the name, e.g. "Workstations / Floor 1 - Row A". */
  path?: string;
  /** Optional tag pill beside the name, e.g. the module that owns a location. */
  badge?: string;
}

export interface SearchableComboboxProps {
  options: ComboboxOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  /**
   * Shown when the dropdown has no options. A node, so it can carry the way out,
   * e.g. a link to the setting that hides the options.
   */
  emptyMessage?: React.ReactNode;
  /**
   * A sentence under the options for a partial answer, e.g. places matched but
   * not offered. Shown only beside rows; an empty list has `emptyMessage`.
   */
  listNote?: React.ReactNode;
  createLabel?: string;
  /**
   * Offer "create new" even before anything is typed. Off by default: in a long
   * list it belongs under the narrowed answer.
   */
  alwaysOfferCreate?: boolean;
  /**
   * Options still loading: the panel says so instead of "empty" and offers no
   * "create new", which could duplicate a record about to be listed.
   */
  loading?: boolean;
  /**
   * The options could not be read: the panel shows a retry, never `emptyMessage`,
   * and offers no "create new", which could duplicate an unlisted record.
   */
  failure?: { error: unknown; onRetry: () => void } | null;
  title?: string;
  /**
   * Caller's own trigger in place of the field. One element that takes a ref and
   * spreads props (a `Button`): the desktop popover puts `aria-expanded` and the
   * other trigger props on it, not on a wrapper.
   */
  trigger?: React.ReactElement;
  onClose?: () => void;
  /**
   * Takes focus after a pick closes the panel, instead of the trigger (an order
   * line sends it to the quantity). Runs once the panel is gone, so the two
   * cannot race.
   */
  onAfterSelect?: () => void;
  onCreateNew?: (query: string) => void;
  /**
   * Server-side search: the options are taken as the answer and not filtered
   * again here. Called with "" when the panel closes. While `loading`, Enter does
   * not pick: the first row may belong to the previous query.
   */
  onSearchChange?: (query: string) => void;
  /**
   * Validation message, same contract as Input: the trigger gets aria-invalid and
   * points at the message, which announces itself.
   */
  error?: string;
  /** Set on the trigger so a form can move focus to the first bad field. */
  id?: string;
  /**
   * Lets the reader choose "none". For optional fields only: without it a value
   * set by accident can only be swapped for another.
   */
  clearable?: boolean;
  /** What choosing nothing is called here, e.g. "No category". */
  clearLabel?: string;
  /** Visible label above the trigger, wired via htmlFor/id. Mirrors Input. */
  label?: string;
  /**
   * An aria-hidden star on the label and `aria-required` on the trigger. No
   * native `required`: the trigger is a button with role `combobox`.
   */
  required?: boolean;
  labelClassName?: string;
  wrapperClassName?: string;
  /**
   * Tier of the surface the picker opens from. The default paints above ordinary
   * dialogs but *behind* a fullscreen one; name its tier, as for `ActionMenu`'s
   * `layer`.
   */
  layer?: SheetZTier;
  /** The trigger cannot be opened — a field the reader may not change. */
  disabled?: boolean;
  /** Takes the focus as it mounts: the first field of a sheet. */
  focusOnMount?: boolean;
  /** Names the trigger when the field has no visible label (a cell in a row). */
  "aria-label"?: string;
  /**
   * Keep the chosen record on one line from `sm:` up (name and path, ellipsis,
   * both whole in the title), so a form row keeps one height. On a phone it
   * wraps: no neighbour to match and no hover.
   */
  singleLineWide?: boolean;
  /**
   * One line at every width, for a toolbar control that shares a height with its
   * neighbours on a phone too.
   */
  singleLine?: boolean;
}

/** A row the arrows walk: "none of these", a record, or the way to add one. */
interface Row {
  key: string;
  take: () => void;
}

const CLEAR_KEY = "clear";
const CREATE_KEY = "create";
const optionKey = (id: string) => `option-${id}`;

interface RowProps {
  /** The keys stand on it. */
  active: boolean;
  /** What makes the button an option the search box can point at. */
  asOption?: Pick<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "id" | "role" | "tabIndex" | "aria-selected"
  >;
}

/**
 * The row the keys have reached, while the focus stays in the search box. None
 * as the list opens; what is typed makes the first match the active one, as that
 * is the one Enter takes.
 */
function useActiveRow(
  rows: Row[],
  {
    query,
    settled,
    first,
    chosen,
  }: {
    query: string;
    /** The rows answer the query on screen, not the one before it. */
    settled: boolean;
    first?: string;
    chosen?: string;
  },
) {
  const listId = React.useId();
  const [reached, setReached] = React.useState<{
    key: string;
    query: string;
  } | null>(null);

  const indexOf = (key?: string) => rows.findIndex((row) => row.key === key);
  const arrowed = reached?.query === query ? indexOf(reached.key) : -1;
  const matched = settled && query.trim() ? indexOf(first) : -1;
  const active = arrowed === -1 ? matched : arrowed;
  // By place, not by record: an id may hold a space, which `aria-activedescendant`
  // would read as two.
  const activeId = active === -1 ? undefined : `${listId}-${active}`;

  React.useEffect(() => {
    if (!activeId) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId, query]);

  const step = (by: 1 | -1) => {
    const next =
      active === -1
        ? Math.max(indexOf(chosen), indexOf(first))
        : Math.min(Math.max(active + by, 0), rows.length - 1);
    if (rows[next]) setReached({ key: rows[next].key, query });
  };

  return {
    listId,
    activeId,
    step,
    take: () => rows[active]?.take(),
    /** The row at `index`, tied to the search box. */
    rowAt: (index: number, selected: boolean): RowProps => ({
      active: index === active,
      asOption: {
        id: `${listId}-${index}`,
        role: "option",
        // The arrows walk the rows; Tab goes past the list.
        tabIndex: -1,
        "aria-selected": selected,
      },
    }),
  };
}

/** A row of a list with nothing in it to walk: a plain button. */
const LONE_ROW: RowProps = { active: false };

/**
 * "None of these" as a row in the list, so it works the same in popover and phone
 * sheet and does not sit inside the trigger's touch target.
 */
const ClearOption: React.FC<{
  shown: boolean;
  label?: string;
  row: RowProps;
  onSelect: () => void;
}> = ({ shown, label, row, onSelect }) => {
  const { t } = useTranslation("common");
  if (!shown) return null;
  return (
    <button
      type="button"
      {...row.asOption}
      onClick={onSelect}
      className={cn(
        "w-full flex items-center gap-3 p-2.5 mb-0.5 rounded-lg hover:bg-surface-raised text-on-secondary transition-all text-left",
        row.active && "bg-surface-raised",
      )}
    >
      <div className="w-8 h-8 rounded-md bg-surface-inset text-on-muted flex items-center justify-center shrink-0">
        <X size={16} strokeWidth={2} />
      </div>
      <span className="flex-1 min-w-0 font-medium text-sm truncate">
        {label ?? t("actions.clear")}
      </span>
    </button>
  );
};

/** One record of the list. */
const OptionRow: React.FC<{
  option: ComboboxOption;
  isSelected: boolean;
  iconColumn: boolean;
  row: RowProps;
  onSelect: () => void;
}> = ({ option, isSelected, iconColumn, row, onSelect }) => (
  <button
    type="button"
    {...row.asOption}
    onClick={onSelect}
    title={option.name}
    className={cn(
      "w-full flex items-center gap-3 p-2.5 rounded-lg transition-all text-left",
      // Selected row: brand tint, neutral label
      // (UI_GUIDELINES §1.1).
      isSelected
        ? "bg-primary-50 text-on font-semibold"
        : "hover:bg-surface-raised text-on-secondary",
      row.active &&
        (isSelected
          ? "ring-1 ring-inset ring-primary-400"
          : "bg-surface-raised"),
    )}
  >
    {iconColumn && !option.icon && (
      <span aria-hidden="true" className="w-8 shrink-0" />
    )}
    {option.icon && (
      <div
        className={cn(
          "w-8 h-8 rounded-md flex items-center justify-center shrink-0",
          isSelected
            ? "bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-500"
            : "bg-surface-inset text-on-muted",
        )}
      >
        <DynamicIcon name={option.icon} size={16} strokeWidth={2} />
      </div>
    )}
    <span className="flex-1 min-w-0">
      <span className="row-name block font-medium text-sm">{option.name}</span>
      {option.path && (
        <span
          className={cn(
            "row-name block text-xs",
            // Muted text on the raised fill falls short of 4.5:1.
            row.active ? "text-on-secondary" : "text-on-muted",
          )}
        >
          {option.path}
        </span>
      )}
    </span>
    {option.badge && (
      <Badge variant="secondary" className="shrink-0">
        {option.badge}
      </Badge>
    )}
    {isSelected && (
      <Check
        size={16}
        className="shrink-0 text-primary-600"
        strokeWidth={2.5}
      />
    )}
  </button>
);

/** The way to add what the list lacks, under its rows. */
const CreateRow: React.FC<{
  label: string;
  row: RowProps;
  onCreate: () => void;
}> = ({ label, row, onCreate }) => (
  // The list has a 4px gutter and the search box 12px; this button
  // lines up with the search box and leaves a gap at the sheet's
  // bottom.
  <button
    type="button"
    {...row.asOption}
    onClick={onCreate}
    className={cn(
      "flex min-h-control md:min-h-10 items-center gap-2 p-2.5 mx-2 mt-1 mb-2 rounded-lg border border-dashed border-border text-on-secondary hover:border-primary-400 hover:text-primary-600 hover:bg-primary-500/5 transition-all text-left",
      row.active && "border-primary-400 bg-primary-50 text-on",
    )}
  >
    <Plus size={16} className="shrink-0" />
    <span className="text-sm font-medium">{label}</span>
  </button>
);

interface ComboboxPanelProps {
  titleId: string;
  title?: string;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchPlaceholder?: string;
  visibleOptions: ComboboxOption[];
  value: string;
  emptyMessage?: React.ReactNode;
  listNote?: React.ReactNode;
  clearable?: boolean;
  clearLabel?: string;
  handleSelect: (id: string) => void;
  handleOpenChange: (next: boolean) => void;
  /** Closes without calling `onClose`, unlike the header's X; "create new" uses it. */
  setOpen: (next: boolean) => void;
  onCreateNew?: (query: string) => void;
  createLabel?: string;
  alwaysOfferCreate?: boolean;
  loading?: boolean;
  failure?: SearchableComboboxProps["failure"];
}

/**
 * The rows the panel shows for these props, and the active one. Without a record
 * there is no list to walk: what is left are plain buttons.
 */
function usePanelRows({
  searchQuery,
  setSearchQuery,
  visibleOptions,
  value,
  clearable,
  handleSelect,
  setOpen,
  onCreateNew,
  createLabel,
  alwaysOfferCreate,
  loading,
  failure,
}: ComboboxPanelProps) {
  const hasRows = visibleOptions.length > 0;
  const offersClear = Boolean(clearable) && Boolean(value);
  const firstRecord = offersClear ? 1 : 0;
  // Shown for a typed query, and for an empty one when the list is empty: with
  // no partners yet, nobody types, and the way to create one must be there.
  const wantsCreate =
    alwaysOfferCreate || Boolean(searchQuery.trim()) || !hasRows;
  const offersCreate =
    Boolean(onCreateNew && createLabel) && !loading && !failure && wantsCreate;
  const createNew = () => {
    onCreateNew?.(searchQuery);
    setOpen(false);
    setSearchQuery("");
  };

  const rows: Row[] = visibleOptions.map((option) => ({
    key: optionKey(option.id),
    take: () => handleSelect(option.id),
  }));
  if (offersClear)
    rows.unshift({ key: CLEAR_KEY, take: () => handleSelect("") });
  if (offersCreate) rows.push({ key: CREATE_KEY, take: createNew });

  const active = useActiveRow(hasRows ? rows : [], {
    query: searchQuery,
    settled: !loading,
    first: hasRows ? optionKey(visibleOptions[0].id) : undefined,
    chosen: value ? optionKey(value) : undefined,
  });
  const rowAt = (index: number, selected = false) =>
    hasRows ? active.rowAt(index, selected) : LONE_ROW;

  return {
    hasRows,
    offersClear,
    offersCreate,
    createNew,
    active,
    clear: rowAt(0),
    record: (index: number) =>
      rowAt(firstRecord + index, visibleOptions[index].id === value),
    create: rowAt(firstRecord + visibleOptions.length),
  };
}

/** The search box: the focus stays in it while the arrows walk the rows below. */
const PanelSearch: React.FC<{
  query: string;
  setQuery: (q: string) => void;
  placeholder?: string;
  /** The list below, when it has rows. */
  listId?: string;
  activeId?: string;
  onKeyDown: (e: React.KeyboardEvent) => void;
}> = ({ query, setQuery, placeholder, listId, activeId, onKeyDown }) => {
  const { t } = useTranslation("common");
  return (
    <div className="p-3 border-b border-border shrink-0">
      <div className="relative">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 text-on-muted"
          size={16}
        />
        <input
          data-search-field
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={Boolean(listId)}
          aria-controls={listId}
          aria-activedescendant={activeId}
          autoComplete="off"
          enterKeyHint="search"
          aria-label={placeholder ?? t("common:actions.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="w-full h-control md:h-10 pl-9 pr-9 bg-surface border border-border rounded-lg outline-none focus:border-primary-500 focus:bg-surface-card transition-all text-sm"
          autoFocus
        />
        {query && (
          <button
            type="button"
            aria-label={t("actions.clear")}
            onClick={() => setQuery("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-on-muted hover:text-on-secondary"
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
};

/** Header, search and list, one markup for both the popover and the phone sheet. */
const ComboboxPanel: React.FC<ComboboxPanelProps> = (props) => {
  const {
    titleId,
    title,
    searchQuery,
    setSearchQuery,
    searchPlaceholder,
    visibleOptions,
    value,
    emptyMessage,
    listNote,
    clearLabel,
    handleSelect,
    handleOpenChange,
    createLabel,
    loading,
    failure,
  } = props;
  const { t } = useTranslation("common");
  const waiting = Boolean(loading) && visibleOptions.length === 0;
  // A scan ends with Enter before the server answers, so the pick waits: the
  // first row of that query's answer is taken when it lands. Typing on drops it.
  const pendingPick = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (loading || pendingPick.current === null) return;
    if (pendingPick.current !== searchQuery) {
      pendingPick.current = null;
      return;
    }
    pendingPick.current = null;
    if (visibleOptions.length > 0) handleSelect(visibleOptions[0].id);
  }, [loading, searchQuery, visibleOptions, handleSelect]);

  const { hasRows, offersClear, offersCreate, createNew, active, ...rowOf } =
    usePanelRows(props);

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active.step(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    // The phone sheet sits inside its form, so a bare Enter would submit it
    // with this field unanswered.
    if (e.key !== "Enter") return;
    e.preventDefault();
    // While loading it is remembered for the answer: a scanner sends Enter
    // before the search returns.
    if (active.activeId) active.take();
    else if (loading && searchQuery.trim()) pendingPick.current = searchQuery;
  };

  // If any row has an icon, or the "none" row (which has one) is shown, rows
  // without one keep its room so the names stay in one column.
  const iconColumn = offersClear || visibleOptions.some((o) => o.icon);
  return (
    <>
      <div className="flex items-center justify-between p-3 border-b border-border shrink-0">
        {/* Level two in the outline, without the display face an `h2` is set in. */}
        <div
          id={titleId}
          role="heading"
          aria-level={2}
          className="text-base font-semibold text-on"
        >
          {title}
        </div>
        <button
          type="button"
          aria-label={t("a11y.close")}
          onClick={() => handleOpenChange(false)}
          className="w-7 h-7 rounded-full hover:bg-surface-raised flex items-center justify-center text-on-muted hover:text-on-secondary transition-colors"
        >
          <X size={16} />
        </button>
      </div>

      <PanelSearch
        query={searchQuery}
        setQuery={setSearchQuery}
        placeholder={searchPlaceholder}
        listId={hasRows ? active.listId : undefined}
        activeId={active.activeId}
        onKeyDown={handleSearchKeyDown}
      />

      {visibleOptions.length > 0 && listNote && (
        <p className="px-3 py-2 text-xs text-on-muted border-b border-border">
          {listNote}
        </p>
      )}

      {failure && !waiting && (
        <InlineQueryError
          error={failure.error}
          onRetry={failure.onRetry}
          className="justify-center px-3 py-4"
        />
      )}

      <div
        {...(hasRows && {
          id: active.listId,
          role: "listbox",
          "aria-labelledby": titleId,
          "data-dialog-list": "",
          // Else the browser makes the scrolling box itself a Tab stop.
          tabIndex: -1,
        })}
        className="flex-1 min-h-0 overflow-y-auto p-1 outline-none"
      >
        <ClearOption
          shown={offersClear}
          label={clearLabel}
          row={rowOf.clear}
          onSelect={() => handleSelect("")}
        />
        {waiting ? (
          <div className="py-10 text-center">
            <p className="text-sm text-on-muted font-medium">
              {t("messages.loading")}
            </p>
          </div>
        ) : !hasRows ? (
          !failure && (
            <div className="py-10 text-center">
              <p className="text-sm text-on-muted font-medium">
                {emptyMessage}
              </p>
            </div>
          )
        ) : (
          <div className="space-y-0.5">
            {visibleOptions.map((option, index) => (
              <OptionRow
                key={option.id}
                option={option}
                isSelected={option.id === value}
                iconColumn={iconColumn}
                row={rowOf.record(index)}
                onSelect={() => handleSelect(option.id)}
              />
            ))}
          </div>
        )}

        {offersCreate && createLabel && (
          <CreateRow
            label={createLabel.replace(/\{\{query\}\}/g, searchQuery)}
            row={rowOf.create}
            onCreate={createNew}
          />
        )}
      </div>
    </>
  );
};

/** The trigger shortens what does not fit; its title carries the whole. */
function triggerTitle(option?: ComboboxOption, clipped?: boolean) {
  if (!clipped || !option?.path) return option?.name;
  return `${option.name} · ${option.path}`;
}

/** The chosen record as the trigger shows it: icon, name and path. */
function SelectedRecord({
  option,
  singleLine,
  singleLineWide,
}: {
  option: ComboboxOption;
  singleLine?: boolean;
  singleLineWide?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 flex-1 min-w-0">
      {option.icon && (
        <div className="w-5 h-5 text-primary-600 flex items-center justify-center shrink-0">
          <DynamicIcon name={option.icon} size={16} strokeWidth={2} />
        </div>
      )}
      <span
        className={cn(
          "flex-1 min-w-0",
          singleLineWide && "sm:flex sm:items-baseline sm:gap-2",
          singleLine && "flex items-baseline gap-2",
        )}
      >
        <span
          className={cn(
            "row-name block",
            singleLineWide && "sm:truncate",
            singleLine && "truncate",
          )}
        >
          {option.name}
        </span>
        {option.path && (
          <span
            className={cn(
              "row-name block text-xs text-on-muted",
              // No width of its own: it takes what the name leaves.
              singleLineWide && "sm:flex-1 sm:truncate",
              singleLine && "flex-1 truncate",
            )}
          >
            {option.path}
          </span>
        )}
      </span>
    </div>
  );
}

/** The words the field falls back to when its caller passes none. */
function useComboboxText(given: {
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: React.ReactNode;
  title?: string;
  label?: string;
}) {
  const { t } = useTranslation("common");
  return {
    placeholderText: given.placeholder ?? t("actions.select"),
    searchPlaceholderText: given.searchPlaceholder ?? t("actions.search"),
    emptyText: given.emptyMessage ?? t("noResults"),
    // The open list says which field it answers: "Select…" alone does not.
    titleText: given.title ?? given.label ?? t("actions.select"),
  };
}

export const SearchableCombobox: React.FC<SearchableComboboxProps> = ({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  listNote,
  createLabel,
  alwaysOfferCreate,
  loading,
  failure,
  title,
  trigger,
  onClose,
  onAfterSelect,
  onCreateNew,
  onSearchChange,
  error,
  id,
  label,
  required,
  clearable = false,
  clearLabel,
  layer,
  labelClassName,
  wrapperClassName,
  disabled,
  focusOnMount,
  "aria-label": ariaLabel,
  singleLineWide,
  singleLine,
}) => {
  // Below `sm:` the panel is a bottom sheet (UI_GUIDELINES §4.3). Default texts
  // are translated, not English literals in default parameters.
  const { placeholderText, searchPlaceholderText, emptyText, titleText } =
    useComboboxText({
      placeholder,
      searchPlaceholder,
      emptyMessage,
      title,
      label,
    });

  const isDesktop = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = React.useState(false);
  // Radix hands focus back to the trigger on close, which would steal it from the
  // layer "create new" opens, or from the field `onAfterSelect` moves to. If
  // nothing took focus, the trigger gets it back.
  const keepFocusOnClose = React.useRef(false);
  const afterSelect = React.useRef<(() => void) | null>(null);
  const [searchQuery, setQuery] = React.useState("");
  const setSearchQuery = (next: string) => {
    setQuery(next);
    onSearchChange?.(next);
  };
  const generatedId = React.useId();
  const triggerId = id ?? generatedId;
  const errorId = `${triggerId}-error`;
  const titleId = `${triggerId}-title`;
  const panelId = `${triggerId}-panel`;

  // Both scans are skipped where they would answer nothing: one closed picker per
  // row over a thousand rows would cost the square of the list on every render.
  const selectedOption = value
    ? options.find((opt) => opt.id === value)
    : undefined;
  const visibleOptions = open
    ? filteredOptions(options, searchQuery, !onSearchChange)
    : NO_OPTIONS;

  const handleSelect = (id: string) => {
    if (onAfterSelect) {
      afterSelect.current = onAfterSelect;
      // The caller places the focus when the panel is gone; the hand-back to
      // the trigger would land after that and take it away.
      keepFocusOnClose.current = true;
    }
    onChange(id);
    setOpen(false);
    setSearchQuery("");
    if (onClose) onClose();
  };

  // The phone sheet has handed focus back by now, so the caller's move comes
  // after it; on desktop the popover hands back later, which `keepFocusOnClose`
  // stops.
  React.useEffect(() => {
    if (open) {
      // A hand-back belongs to one close; the next close decides again.
      keepFocusOnClose.current = false;
      return;
    }
    const move = afterSelect.current;
    if (!move) return;
    afterSelect.current = null;
    move();
  }, [open]);

  const handleCreateNew = onCreateNew
    ? (query: string) => {
        keepFocusOnClose.current = true;
        onCreateNew(query);
        // Two frames on, any layer the door opened has run its effects; focus
        // still on the body goes back to the trigger.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!active || active === document.body) {
              document.getElementById(triggerId)?.focus();
            }
          }),
        );
      }
    : undefined;

  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (!isOpen) {
      setSearchQuery("");
      if (onClose) onClose();
    }
  };

  const triggerRef = React.useRef<HTMLButtonElement>(null);
  useFocusOnMount(triggerRef, focusOnMount);
  const defaultTrigger = (
    <button
      ref={triggerRef}
      type="button"
      // `combobox`, as Radix's `Select` trigger: axe rejects `aria-required` on a
      // plain button and readers drop it. The label names it via `htmlFor`.
      role="combobox"
      id={triggerId}
      onClick={() => setOpen(true)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown") return;
        e.preventDefault();
        setOpen(true);
      }}
      disabled={disabled}
      // The trigger shortens a name that does not fit; the title carries the
      // whole of it, as the list rows do.
      title={triggerTitle(selectedOption, singleLine || singleLineWide)}
      aria-label={ariaLabel}
      aria-invalid={error ? true : undefined}
      aria-required={required || undefined}
      aria-describedby={error ? errorId : undefined}
      // Radix sets these on the desktop trigger; the phone sheet has no Radix, so
      // the trigger states them itself.
      aria-haspopup="dialog"
      aria-expanded={open}
      // A combobox names the popup it opens. Ours, not Radix's id, so the
      // sheet below `sm:` carries the same one.
      aria-controls={panelId}
      className={cn(
        // Shared control height (§2.2) and the field's border and padding
        // (§2.10). A value never recolors the border or weight; only error and
        // focus do. A minimum height, so a long name wraps on a phone instead of
        // clipping.
        "hit-y w-full min-h-control md:min-h-10 px-3 py-1.5 bg-surface-card border rounded-lg transition-all outline-none text-sm text-left flex items-center justify-between gap-3",
        // `outline-none` needs a visible focus ring; the same one as Input.
        "focus-visible:ring-2 focus-visible:ring-primary-500/20 focus-visible:border-primary-500",
        error
          ? "border-red-500 text-on focus-visible:ring-red-500/20 focus-visible:border-red-500"
          : "border-border",
        value ? "text-on" : "text-on-muted",
        // By the element's state, not the prop: a disabled `<fieldset>`
        // around the field disables this button without telling it.
        "disabled:cursor-not-allowed disabled:opacity-60",
      )}
    >
      {selectedOption ? (
        <SelectedRecord
          option={selectedOption}
          singleLine={singleLine}
          singleLineWide={singleLineWide}
        />
      ) : (
        <span className="min-w-0 truncate">{placeholderText}</span>
      )}
      <svg
        className="w-4 h-4 shrink-0 text-on-muted"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M19 9l-7 7-7-7"
        />
      </svg>
    </button>
  );

  const triggerNode = trigger ? (
    <div onClick={() => setOpen(true)}>{trigger}</div>
  ) : (
    defaultTrigger
  );

  /**
   * Flex children: header and search keep their height, the list scrolls.
   * `min-h-0` lets it shrink, else a long list's tail is unreachable.
   */
  // Built only while open: with a closed picker per row, each holding all
  // rows, that would be millions of elements on every render.
  const panel = !open ? null : (
    <ComboboxPanel
      titleId={titleId}
      title={titleText}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      searchPlaceholder={searchPlaceholderText}
      visibleOptions={visibleOptions}
      value={value}
      emptyMessage={emptyText}
      listNote={listNote}
      clearable={clearable}
      clearLabel={clearLabel}
      handleSelect={handleSelect}
      handleOpenChange={handleOpenChange}
      setOpen={setOpen}
      onCreateNew={handleCreateNew}
      createLabel={createLabel}
      alwaysOfferCreate={alwaysOfferCreate}
      loading={loading}
      failure={failure}
    />
  );

  const field = (control: React.ReactNode) => (
    <div className={cn("w-full min-w-0 space-y-1.5", wrapperClassName)}>
      {label && (
        <label
          htmlFor={triggerId}
          className={cn(
            // Same label geometry as Input: block, uppercase, 6px stack
            // owned by this wrapper (UI_GUIDELINES §2.10).
            FIELD_LABEL_CLASS,
            labelClassName,
          )}
        >
          {label}
          {required && <RequiredStar />}
        </label>
      )}
      {control}
      {error && (
        <p
          id={errorId}
          role="alert"
          className="text-xs text-red-600 font-medium"
        >
          {error}
        </p>
      )}
    </div>
  );

  /**
   * A phone gets a sheet: the ~550px popover flips above a mid-form trigger and
   * is clamped to the layout viewport, hiding the search field behind browser
   * chrome.
   */
  if (!isDesktop) {
    return field(
      <>
        {triggerNode}
        {open && (
          <Sheet
            open
            onClose={() => handleOpenChange(false)}
            // Above the form it was opened from, and level with it when the
            // caller names a higher tier: nothing paints above a fullscreen one.
            zIndex={layer ?? "modal-nested"}
            aria-labelledby={titleId}
            id={panelId}
          >
            {panel}
          </Sheet>
        )}
      </>,
    );
  }

  return field(
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      {/* The caller's trigger itself, not the `div` the sheet branch wraps it
          in: the trigger props land on the element they name. */}
      <PopoverPrimitive.Trigger asChild>
        {trigger ?? defaultTrigger}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          id={panelId}
          aria-labelledby={titleId}
          className={cn(
            LAYER_TO_CLASS[layer ?? "confirm"],
            "flex flex-col overflow-hidden bg-surface-card rounded-xl shadow-xl border border-border p-1 animate-in fade-in-0 zoom-in-95 duration-200",
          )}
          sideOffset={4}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            if (!keepFocusOnClose.current) return;
            keepFocusOnClose.current = false;
            event.preventDefault();
          }}
          style={{
            width: "var(--radix-popover-trigger-width)",
            // Capped at the room Radix measured, so a short window shrinks the
            // list instead of pushing the search field off screen.
            maxHeight:
              "min(600px, var(--radix-popover-content-available-height))",
          }}
        >
          {panel}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>,
  );
};

const NO_OPTIONS: ComboboxOption[] = [];

function filteredOptions(
  options: ComboboxOption[],
  searchQuery: string,
  narrow: boolean,
) {
  // A caller that searches on the server has already narrowed them.
  if (!narrow || !searchQuery.trim()) return options;
  const query = searchQuery.toLowerCase();
  // The path is shown under the name, so it is part of what the reader sees
  // and part of what they type: "receiving" has to find every shelf under it.
  return options.filter(
    (opt) =>
      opt.name.toLowerCase().includes(query) ||
      (opt.path?.toLowerCase().includes(query) ?? false),
  );
}
