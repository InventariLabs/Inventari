/**
 * The two ways a row of a list of products opens its card (UI_GUIDELINES
 * §4.5): the product's name, a link to the product's page, and a click
 * anywhere else on the row.
 */
import { Link } from "react-router-dom";

/** What inside a row answers a click itself. */
const OWN_CLICK = "a, button, input, label, select, textarea, [data-row-skip]";

/**
 * The product's name. A plain click or Enter opens the card; a middle or a
 * Ctrl click follows the link to the page, in a tab of its own.
 */
export function ProductNameLink({
  itemId,
  onOpen,
  open = false,
  className,
  children,
}: {
  itemId: string;
  onOpen: () => void;
  /** This row's card is the one open. */
  open?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={`/inventory/items/${itemId}`}
      data-row-opener=""
      aria-haspopup="dialog"
      aria-current={open ? "true" : undefined}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
          return;
        }
        event.preventDefault();
        // Not every browser focuses a clicked link, and the card hands the
        // focus back to what held it.
        event.currentTarget.focus({ preventScroll: true });
        onOpen();
      }}
    >
      {children}
    </Link>
  );
}

/**
 * The click handler of the row around that name. A control in the row keeps
 * its own click, as do a click that ends a selection of text and one from a
 * dialog a cell has put elsewhere in the page.
 */
export function openOnRowClick(onOpen: () => void) {
  return (event: React.MouseEvent<HTMLElement>) => {
    const row = event.currentTarget;
    const target = event.target as Element;
    if (!row.contains(target) || target.closest(OWN_CLICK)) return;
    if (window.getSelection()?.toString()) return;
    row
      .querySelector<HTMLElement>("[data-row-opener]")
      ?.focus({ preventScroll: true });
    onOpen();
  };
}
