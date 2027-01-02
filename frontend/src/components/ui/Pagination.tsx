import { useRef, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PHONE_QUERY } from "@/components/ui/ActionBar";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { formatNumberLocale } from "@/utils/formatters";

const DEFAULT_PAGE_SIZES = [25, 50, 100, 200];
/** In a narrower column the two words leave the range no room: chevrons only. */
const WORDS_NEED_ROOM = "[@container(max-width:29.99rem)]:sr-only";

export interface PagingProps {
  skip: number;
  limit: number;
  total: number;
  /**
   * The list stopped counting at `total` (`total_capped`): the bar says "of more
   * than" and keeps "next" open past it.
   */
  totalCapped?: boolean;
  /**
   * A cursor-paged list: the cursor decides "next". A capped total the pages have
   * passed gives way to the rows walked, as later pages carry the first page's
   * count.
   */
  keyset?: { rows: number; hasNext: boolean };
  onPrev: () => void;
  onNext: () => void;
}

interface PaginationProps extends PagingProps {
  /** Rows the reader's settings keep out of `total`, said beside it. */
  hidden?: number;
  /** Change rows per page. Omit to leave the picker out. */
  onLimitChange?: (limit: number) => void;
  pageSizeOptions?: number[];
}

function readPage({
  skip,
  limit,
  total: counted,
  totalCapped: countCapped = false,
  keyset,
}: PagingProps) {
  let total = counted;
  let capped = countCapped;
  if (keyset && countCapped) {
    const walked = skip + keyset.rows;
    total = keyset.hasNext ? Math.max(counted, walked) : walked;
    capped = keyset.hasNext;
  }
  const isFirst = skip < limit;
  const isLast = keyset ? !keyset.hasNext : !capped && skip + limit >= total;
  const range = `${formatNumberLocale(skip + 1, 0)}–${formatNumberLocale(
    Math.min(skip + limit, total),
    0,
  )}`;
  return {
    total,
    capped,
    range,
    isFirst,
    isLast,
    // Everything is on the one page there is, or there is nothing at all.
    onePage: counted === 0 || (isFirst && isLast),
  };
}

/**
 * The two arrows and the range for a list's top bar, beside its count. The bar
 * says when they show (`useArrowsRoom` in `ListControlBar.tsx`).
 */
export function PaginationArrows(props: PagingProps) {
  const { t } = useTranslation("common");
  const { total, range, isFirst, isLast, onePage } = readPage(props);
  if (onePage) return null;
  // The digits of the last page's range: what the first page is measured for.
  const widest = `${2 * formatNumberLocale(total, 0).length + 1}ch`;
  return (
    // The group's name tells this pair from the one under the list.
    <span
      role="group"
      aria-label={t("pagination.top")}
      className="flex shrink-0 items-center gap-2 group-data-[arrows=hidden]/filters:hidden"
    >
      <span
        style={{ "--widest": widest } as CSSProperties}
        className="text-xs font-medium text-on tabular-nums group-data-[arrows=measured]/filters:min-w-[var(--widest)]"
      >
        {range}
      </span>
      <span className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="iconSm"
          aria-label={t("actions.previous")}
          disabled={isFirst}
          onClick={props.onPrev}
        >
          <ChevronLeft size={16} />
        </Button>
        <Button
          variant="outline"
          size="iconSm"
          aria-label={t("actions.next")}
          disabled={isLast}
          onClick={props.onNext}
        >
          <ChevronRight size={16} />
        </Button>
      </span>
    </span>
  );
}

/**
 * The line under a list. Draws nothing when there is nothing to page through and
 * no smaller page size would split the rows.
 */
export default function Pagination(props: PaginationProps) {
  const {
    skip,
    limit,
    hidden = 0,
    onPrev,
    onNext,
    onLimitChange,
    pageSizeOptions = DEFAULT_PAGE_SIZES,
  } = props;
  const { t } = useTranslation("common");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const nextRef = useRef<HTMLButtonElement>(null);
  const { total, capped, range, isFirst, isLast, onePage } = readPage(props);

  const picker = isPhone ? undefined : onLimitChange;
  const splits = pageSizeOptions.some((size) => size < limit && size < total);
  if (total === 0 || (onePage && !(picker && splits))) return null;

  const sizes = pageSizeOptions.includes(limit)
    ? pageSizeOptions
    : [...pageSizeOptions, limit].sort((a, b) => a - b);

  // The button to the first page goes away with the press: hand its focus on.
  const goBack = () => {
    if (skip <= limit) nextRef.current?.focus();
    onPrev();
  };

  return (
    // The distance from the rows is its own, whatever the page spaces its blocks by.
    <div className="!mt-3 flex items-center justify-between gap-x-5 px-1 text-sm [container-type:inline-size] md:justify-end">
      {picker && (
        <NativeSelect
          plain
          size="sm"
          wrapperClassName="w-fit"
          className="text-sm"
          aria-label={t("pagination.rowsPerPage")}
          value={String(limit)}
          onChange={(e) => picker(Number(e.target.value))}
        >
          {sizes.map((size) => (
            <option key={size} value={size}>
              {t("pagination.perPage", { count: size })}
            </option>
          ))}
        </NativeSelect>
      )}
      <span className="text-on-secondary tabular-nums">
        <span className="font-medium text-on">{range}</span>{" "}
        {t("pagination.of")}{" "}
        <span className="font-medium text-on">
          {capped
            ? t("pagination.moreThan", { count: total })
            : formatNumberLocale(total, 0)}
        </span>
        {hidden > 0 && (
          <span className="text-on-muted">
            {" · "}
            {t("pagination.hidden", { hidden })}
          </span>
        )}
      </span>
      {isPhone ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="outline"
            size="icon"
            aria-label={t("actions.previous")}
            disabled={isFirst}
            onClick={onPrev}
          >
            <ChevronLeft size={16} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("actions.next")}
            disabled={isLast}
            onClick={onNext}
          >
            <ChevronRight size={16} />
          </Button>
        </span>
      ) : (
        <span className="flex items-center gap-2">
          {!isFirst && (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<ChevronLeft size={14} />}
              onClick={goBack}
            >
              <span className={WORDS_NEED_ROOM}>{t("actions.previous")}</span>
            </Button>
          )}
          {/* On the last page it stays, disabled, so the button before it does
              not slide under the pointer. */}
          <Button
            ref={nextRef}
            variant="outline"
            size="sm"
            rightIcon={<ChevronRight size={14} />}
            disabled={isLast}
            onClick={onNext}
          >
            <span className={WORDS_NEED_ROOM}>{t("actions.next")}</span>
          </Button>
        </span>
      )}
    </div>
  );
}
