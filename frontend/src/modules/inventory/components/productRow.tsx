/**
 * The two ways a row of a list of products opens its card (UI_GUIDELINES
 * §4.5): the product's name, a link to the product's page, and a click
 * anywhere else on the row.
 */
import { Link } from "react-router-dom";

/** What inside a row answers a click itself. */
const OWN_CLICK = "a, button, input, label, select, textarea, [data-row-skip]";

/**
 * The product's name: a plain click or Enter opens the card, a middle or Ctrl click
 * opens the page in a new tab.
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
        // Not every browser focuses a clicked link, and the card returns focus to what
        // held it.
        event.currentTarget.focus({ preventScroll: true });
        onOpen();
      }}
    >
      {children}
    </Link>
  );
}

/**
 * Click handler of the row around that name. A control in the row keeps its own click,
 * as does a click ending a text selection or coming from a dialog a cell portals
 * elsewhere.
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
