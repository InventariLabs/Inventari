import {
  createContext,
  Fragment,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import {
  PHONE_QUERY,
  PhoneActionBar,
  type ActionBarButton,
} from "@/components/ui/ActionBar";
import { ActionMenu, type ActionMenuAction } from "@/components/ui/ActionMenu";
import {
  Button,
  buttonVariants,
  type ButtonProps,
} from "@/components/ui/Button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { useActionBarClaim } from "@/store/actionBarStore";

export interface PageAction extends Omit<
  ActionMenuAction,
  "onSelect" | "className" | "testId"
> {
  /** What pressing does; an action with `to` is a link and needs none. */
  onSelect?: () => void;
  /** The screen the action leads to. */
  to?: string;
  /**
   * The action's place on a phone. `next` is the step that is due in the
   * record's current state, `second` one more beside it; both stand in the
   * bar at the bottom. `create` keeps its place in the header: a list's
   * create button, or the way out of a mode. An action without a role is in
   * the menu.
   */
  role?: "next" | "second" | "create";
  /** The icon of its menu row on a phone, for a button that has none. */
  menuIcon?: ReactNode;
  /** The button's look from `md` up. */
  variant?: ButtonProps["variant"];
  isLoading?: boolean;
  /** The action exists on one side of `md` alone. */
  only?: "phone" | "wide";
  /** From `md` up too, the action is in a menu instead of a button. */
  folded?: boolean;
  /** Gives the button to the menu it opens, which a create button may do. */
  opens?: (trigger: ReactElement) => ReactNode;
  /** From `md` up the icon stands alone, and the label is its name. */
  iconOnly?: boolean;
  /** From `md` up, a divider before it: a destructive button beside a safe one. */
  separated?: boolean;
  /** The button's extra classes from `md` up. */
  className?: string;
  testId?: string;
}

/**
 * What the shell adds to every page's menu on a phone, where its own buttons
 * have no room beside the title.
 */
export const HeaderMenuContext = createContext<PageAction[]>([]);

/**
 * A page's actions, given to `setHeader({ actions })`. The page says what it
 * offers and which step is due; where each one stands is settled here, the
 * same for every screen (UI_GUIDELINES §11.4).
 *
 * The list is in the order the buttons have from `md` up.
 */
export function PageActions({
  actions,
  size,
}: {
  actions: PageAction[];
  /** The buttons' size from `md` up: `sm` where the page says nothing. */
  size?: ButtonProps["size"];
}) {
  return useMediaQuery(PHONE_QUERY) ? (
    <PhoneActions actions={actions} />
  ) : (
    <WideActions actions={actions} size={size} />
  );
}

/** Every action as a function: a link is followed from code in a menu. */
function useRun() {
  const navigate = useNavigate();
  return (action: PageAction) => {
    if (action.to) navigate(action.to);
    else action.onSelect?.();
  };
}

function PhoneActions({ actions }: { actions: PageAction[] }) {
  const { t } = useTranslation("common");
  const run = useRun();
  const fromShell = useContext(HeaderMenuContext);
  const offered = actions.filter((action) => action.only !== "wide");
  const due = offered.find((action) => action.role === "next");
  // A part of the page being worked in may hold the bar: its button is the
  // step that is due, and this page's own steps wait in the menu.
  const holdsBar = useActionBarClaim("header", due !== undefined);
  const next = holdsBar ? due : undefined;
  const second = next && offered.find((action) => action.role === "second");
  const create = offered.find((action) => action.role === "create");
  const inMenu = [...offered, ...fromShell].filter(
    (action) => ![next, second, create].includes(action),
  );
  const toBar = (action: PageAction): ActionBarButton => ({
    id: action.id,
    label: action.label,
    onClick: () => run(action),
    disabled: action.disabled,
    isLoading: action.isLoading,
    testId: action.testId,
  });

  return (
    <div data-page-actions="row" className="flex items-center gap-1">
      {inMenu.length > 0 && (
        <ActionMenu
          presentation="sheet"
          label={t("actions.more")}
          // The target stays 44px; the row is as tall as the buttons beside it.
          triggerClassName="max-md:-my-1"
          actions={inMenu.map((action) => ({
            id: action.id,
            label: action.label,
            description: action.description,
            // As on a button, the spinner takes the icon's place.
            icon: action.isLoading ? (
              <Loader2 className="animate-spin" />
            ) : (
              (action.icon ?? action.menuIcon)
            ),
            badge: action.badge,
            destructive: action.destructive,
            disabled: action.disabled || action.isLoading,
            testId: action.testId,
            onSelect: () => run(action),
          }))}
        />
      )}
      {create && <CreateButton action={create} onPress={() => run(create)} />}
      {next && (
        <PhoneActionBar
          next={toBar(next)}
          second={second ? toBar(second) : undefined}
        />
      )}
    </div>
  );
}

/**
 * The create button beside the title. When its words do not fit there the
 * icon stands alone and the words stay for a screen reader.
 */
function CreateButton({
  action,
  onPress,
}: {
  action: PageAction;
  onPress: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const { label } = action;
  useLayoutEffect(() => {
    const button = ref.current;
    const row = button?.closest("[data-page-header]");
    const title = row?.querySelector("h1");
    if (!button || !row || !title) return;
    // Measured with the words shown and the title on one line: the title is
    // cut short exactly when the two do not fit side by side.
    const measure = () => {
      delete button.dataset.short;
      title.style.whiteSpace = "nowrap";
      const fits = title.scrollWidth <= title.clientWidth;
      title.style.whiteSpace = "";
      if (!fits) button.dataset.short = "";
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(title);
    return () => observer.disconnect();
  }, [label]);

  // The measurement above needs the button's final width as soon as the words
  // come or go, so no size of it or of the words is ever in transition.
  const button = (
    <Button
      ref={ref}
      size="sm"
      variant={action.variant}
      className="group/create shrink-0 whitespace-nowrap transition data-[short]:w-control-sm data-[short]:px-0"
      leftIcon={action.icon}
      disabled={action.disabled}
      isLoading={action.isLoading}
      onClick={action.opens ? undefined : onPress}
      aria-haspopup={action.opens ? "menu" : undefined}
      data-testid={action.testId}
    >
      <span className="transition-none group-data-[short]/create:sr-only">
        {label}
      </span>
    </Button>
  );
  return action.opens ? action.opens(button) : button;
}

function WideActions({
  actions,
  size,
}: {
  actions: PageAction[];
  size?: ButtonProps["size"];
}) {
  const offered = actions.filter((action) => action.only !== "phone");
  const folded = offered.filter((action) => action.folded);
  if (offered.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {offered.map((action) => {
        if (action === folded[0]) {
          return <FoldedMenu key="folded" actions={folded} />;
        }
        if (action.folded) return null;
        return (
          <Fragment key={action.id}>
            {action.separated && (
              <span
                aria-hidden="true"
                className="h-5 w-px shrink-0 bg-border"
              />
            )}
            <WideAction action={action} size={size} />
          </Fragment>
        );
      })}
    </div>
  );
}

/** The actions that stay in a menu from `md` up too. */
function FoldedMenu({ actions }: { actions: PageAction[] }) {
  const { t } = useTranslation("common");
  const run = useRun();
  return (
    <ActionMenu
      label={t("actions.more")}
      actions={actions.map((one) => ({
        ...one,
        className: undefined,
        onSelect: () => run(one),
      }))}
    />
  );
}

function WideAction({
  action,
  size,
}: {
  action: PageAction;
  size?: ButtonProps["size"];
}) {
  const name = action.iconOnly ? action.label : undefined;
  const words = action.iconOnly ? null : action.label;
  if (action.to) {
    return (
      <Link
        to={action.to}
        className={cn(
          buttonVariants({
            variant: action.variant,
            size: action.iconOnly ? "icon" : size,
          }),
          "shrink-0",
          action.className,
        )}
        aria-label={name}
        title={name}
        data-testid={action.testId}
      >
        {action.icon}
        {words}
        {action.badge}
      </Link>
    );
  }
  const button = (
    <Button
      variant={action.variant}
      size={action.iconOnly ? "icon" : (size ?? "sm")}
      className={action.className}
      leftIcon={action.icon}
      disabled={action.disabled}
      isLoading={action.isLoading}
      onClick={action.opens ? undefined : action.onSelect}
      aria-haspopup={action.opens ? "menu" : undefined}
      aria-label={name}
      title={name}
      data-testid={action.testId}
    >
      {words}
      {action.badge}
    </Button>
  );
  if (action.opens) return action.opens(button);
  // A disabled button takes no pointer, so the reason stands on its wrapper.
  return action.description ? (
    <span title={action.description}>{button}</span>
  ) : (
    button
  );
}
