import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { readSessionJson, writeSessionJson } from "@/lib/localStorage";
import { cn } from "@/lib/utils";

/**
 * The parts one record's screen is made of on a phone (UI_GUIDELINES §11.10):
 * a frame per subject, and rows in it.
 */

interface RecordFrameProps {
  title?: string;
  /** A quiet word or one action at the end of the title's row. */
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/** One frame: an optional title over rows split by hairlines. */
export function RecordFrame({
  title,
  aside,
  children,
  className,
  "data-testid": testId,
}: RecordFrameProps) {
  return (
    <section
      data-testid={testId}
      className={cn(
        "rounded-xl border border-border bg-surface-card",
        className,
      )}
    >
      {(title || aside) && (
        <div className="flex min-h-control-lg flex-wrap items-center justify-between gap-x-3 border-b border-border px-4 py-1">
          {title && (
            <h2 className="min-w-0 text-sm font-semibold text-on md:text-base [overflow-wrap:anywhere]">
              {title}
            </h2>
          )}
          {aside && (
            <div className="ml-auto flex items-center gap-2 text-xs text-on-muted">
              {aside}
            </div>
          )}
        </div>
      )}
      <div className="divide-y divide-border px-4">{children}</div>
    </section>
  );
}

export interface RecordField {
  key: string;
  label: string;
  /** Null, undefined, false and the empty string are an empty field. */
  value: ReactNode;
  /** Stays on screen while empty: something the reader has to see to. */
  attention?: boolean;
  testId?: string;
}

const isEmpty = (value: ReactNode) =>
  value === null || value === undefined || value === "" || value === false;

/**
 * Whether a fold of this screen stands open, kept for the browser tab: a
 * record's form is a screen of its own, and coming back draws this one anew.
 */
function useKeptOpen(id: string, byDefault = false) {
  const key = `inventari.record-open:${window.location.pathname}:${id}`;
  const [kept, setKept] = useState(() =>
    readSessionJson<boolean | null>(key, null),
  );
  const keep = (open: boolean) => {
    setKept(open);
    writeSessionJson(key, open);
  };
  return [kept ?? byDefault, keep] as const;
}

/** One field's row, inside a `<dl>`. */
export function FieldRow({
  label,
  children,
  note,
  testId,
}: {
  label: string;
  children: ReactNode;
  /** A quiet line under the whole row that explains the value. */
  note?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex min-h-control-lg flex-wrap items-center gap-x-4 gap-y-0.5 py-2 text-sm"
    >
      <dt className="min-w-0 grow text-on-muted">{label}</dt>
      <dd className="min-w-0 max-w-full text-on [overflow-wrap:anywhere]">
        {children}
      </dd>
      {note && <dd className="w-full text-xs text-on-muted">{note}</dd>}
    </div>
  );
}

/**
 * Fields as rows, the name on the left and the value on the right. A value too
 * long to share the line goes under its name: the name takes the spare width,
 * so a value wrapped onto a line of its own starts at the left edge. Empty
 * fields wait behind one line.
 */
export function FieldRows({ fields }: { fields: readonly RecordField[] }) {
  const { t } = useTranslation("common");
  // A screen's frames are told apart by their first field.
  const [all, setAll] = useKeptOpen(fields[0]?.key ?? "");
  if (fields.length === 0) return null;
  const folded = fields.filter(
    (field) => isEmpty(field.value) && !field.attention,
  );
  if (folded.length === fields.length) {
    return (
      <p className="py-3 text-sm text-on-muted">{t("recordFields.allEmpty")}</p>
    );
  }
  const shown = all ? fields : fields.filter((f) => !folded.includes(f));

  return (
    <div>
      <dl className="divide-y divide-border">
        {shown.map((field) => (
          <FieldRow key={field.key} label={field.label} testId={field.testId}>
            {isEmpty(field.value) ? "—" : field.value}
          </FieldRow>
        ))}
      </dl>
      {folded.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="content"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="min-h-control-lg w-full justify-start rounded-none border-t border-border px-0 text-left text-sm text-on-primary hover:bg-transparent"
        >
          {all
            ? t("recordFields.hideEmpty")
            : t("recordFields.showEmpty", { count: folded.length })}
        </Button>
      )}
    </div>
  );
}

/** What a line says: its name and a quiet line, then the amount. */
function RowFace({
  name,
  detail,
  amount,
  amountDetail,
}: Pick<LineRowProps, "name" | "detail" | "amount" | "amountDetail">) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        <span className="text-sm font-semibold text-on [overflow-wrap:anywhere]">
          {name}
        </span>
        {detail && (
          <span className="text-xs font-normal text-on-muted [overflow-wrap:anywhere]">
            {detail}
          </span>
        )}
      </span>
      {(amount || amountDetail) && (
        <span className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
          {amount && (
            <span className="text-sm font-medium text-on">{amount}</span>
          )}
          {amountDetail && (
            <span className="text-xs font-normal text-on-muted">
              {amountDetail}
            </span>
          )}
        </span>
      )}
    </>
  );
}

interface LineRowProps {
  name: ReactNode;
  /** The quiet line under the name. */
  detail?: ReactNode;
  amount?: ReactNode;
  /** A quiet line under the amount. */
  amountDetail?: ReactNode;
  /** Before the name: a tick, a step number. It takes its own presses. */
  lead?: ReactNode;
  /** What a press opens under the line: its edit, remove and the rest. */
  children?: ReactNode;
  defaultOpen?: boolean;
  testId?: string;
}

/**
 * One line of a record: name and a quiet line on the left, amount on the
 * right. A line with something behind it opens in place.
 */
export function LineRow({
  name,
  detail,
  amount,
  amountDetail,
  lead,
  children,
  defaultOpen = false,
  testId,
}: LineRowProps) {
  const [open, setOpen] = useState(defaultOpen);
  const opens = !isEmpty(children);
  const face = (
    <RowFace
      name={name}
      detail={detail}
      amount={amount}
      amountDetail={amountDetail}
    />
  );
  const box = "flex min-w-0 flex-1 items-center gap-3 text-left";
  return (
    <div data-testid={testId}>
      <div className="flex items-center gap-2">
        {lead}
        {opens ? (
          <Button
            type="button"
            variant="ghost"
            size="content"
            aria-expanded={open}
            onClick={() => setOpen((was) => !was)}
            className={cn(
              box,
              "min-h-record-row justify-start px-0 py-2.5 hover:bg-transparent",
            )}
          >
            {face}
            <ChevronRight
              size={16}
              aria-hidden="true"
              className={cn(
                "shrink-0 text-on-muted transition-transform",
                open && "rotate-90",
              )}
            />
          </Button>
        ) : (
          <div className={cn(box, "min-h-record-row py-2.5")}>{face}</div>
        )}
      </div>
      {opens && open && <div className="space-y-2 pb-3">{children}</div>}
    </div>
  );
}

/** The last row of a frame of lines: one press adds another. */
export function AddRow({
  label,
  onClick,
  disabled,
  testId,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="content"
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      leftIcon={<Plus size={16} aria-hidden="true" />}
      className="flex min-h-control-lg w-full justify-start gap-2 rounded-none px-0 text-left text-sm text-on-primary hover:bg-transparent"
    >
      {label}
    </Button>
  );
}

/** A row that goes to another screen. */
export function LinkRow({
  title,
  hint,
  amount,
  to,
  "data-testid": testId,
}: {
  title: ReactNode;
  hint?: ReactNode;
  amount?: ReactNode;
  to: string;
  "data-testid"?: string;
}) {
  return (
    <Link
      to={to}
      data-testid={testId}
      className="flex min-h-record-row items-center justify-between gap-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <RowFace name={title} detail={hint} amount={amount} />
      <ChevronRight
        size={16}
        aria-hidden="true"
        className="shrink-0 text-on-muted"
      />
    </Link>
  );
}

/**
 * A rarely used part: one row with an arrow that opens it. A native
 * `<details>`, so what it holds stays mounted while closed.
 */
export function FoldRow({
  title,
  hint,
  defaultOpen,
  open: givenOpen,
  onOpenChange,
  children,
  "data-testid": testId,
}: {
  title: string;
  /** One line under the title that says what is inside. */
  hint?: string;
  defaultOpen?: boolean;
  /** Held by the caller, for a part it reads only once opened. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  "data-testid"?: string;
}) {
  const [keptOpen, keepOpen] = useKeptOpen(testId ?? title, defaultOpen);
  const open = givenOpen ?? keptOpen;
  const setOpen = onOpenChange ?? keepOpen;
  return (
    <details
      className="group/fold"
      open={open || undefined}
      onToggle={(event) => {
        if (event.currentTarget.open !== open) {
          setOpen(event.currentTarget.open);
        }
      }}
      data-testid={testId}
    >
      <summary
        className="flex min-h-record-row cursor-pointer list-none items-center justify-between gap-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden"
        data-testid={testId && `${testId}-toggle`}
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-semibold text-on">{title}</span>
          {hint && (
            <span className="line-clamp-2 text-xs text-on-muted [overflow-wrap:anywhere]">
              {hint}
            </span>
          )}
        </span>
        <ChevronRight
          size={16}
          aria-hidden="true"
          className="shrink-0 text-on-muted transition-transform group-open/fold:rotate-90"
        />
      </summary>
      <div className="space-y-4 pb-4">{children}</div>
    </details>
  );
}
