import { useTranslation } from "react-i18next";
import {
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type Over,
  type ScreenReaderInstructions,
  type SensorDescriptor,
  type SensorOptions,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";

/**
 * The data key a draggable or droppable names itself with, in the words the
 * reader sees on it:
 *
 *     useDraggable({ id: `recipe:${recipe.id}`, data: { [DND_LABEL]: recipe.name } })
 *
 * Without it the announcement says the node's id: a slug or a UUID is a bad
 * name, but silence is worse.
 */
export const DND_LABEL = "dndLabel";

/** The node's name in the reader's words, or its machine id when it has none. */
function dragLabel(node: Active | Over | null | undefined): string {
  const label = node?.data?.current?.[DND_LABEL];
  return typeof label === "string" && label.trim() !== ""
    ? label
    : String(node?.id ?? "");
}

/**
 * Screen-reader words for a DndContext, in the reader's language. A context
 * without them goes back to dnd-kit's English defaults silently; the wiring
 * test (`dndA11y.wired.test.tsx`) guards that every one uses this hook.
 *
 * The result is the whole `accessibility` prop, the only place the library
 * takes them: spread as top-level props it compiles and does nothing.
 *
 *     <DndContext accessibility={useDndA11y()} sensors={sensors} onDragEnd={...}>
 */
export function useDndA11y(): {
  announcements: Announcements;
  screenReaderInstructions: ScreenReaderInstructions;
} {
  const { t } = useTranslation("common");

  return {
    screenReaderInstructions: {
      draggable: t("dnd.instructions"),
    },
    announcements: {
      onDragStart: ({ active }) => t("dnd.pickedUp", { id: dragLabel(active) }),
      onDragOver: ({ active, over }) =>
        over
          ? t("dnd.movedOver", { id: dragLabel(active), over: dragLabel(over) })
          : t("dnd.noLongerOver", { id: dragLabel(active) }),
      onDragEnd: ({ active, over }) =>
        over
          ? t("dnd.droppedOver", {
              id: dragLabel(active),
              over: dragLabel(over),
            })
          : t("dnd.dropped", { id: dragLabel(active) }),
      onDragCancel: ({ active }) =>
        t("dnd.cancelled", { id: dragLabel(active) }),
    },
  };
}

/**
 * The sensors every drag context starts from: the pointer, and the keyboard
 * that the screen-reader instruction promises ("press the space bar, move with
 * the arrows"). The wiring test looks for this hook by name.
 *
 * `sortable` makes the arrows move the item among its siblings; a plain
 * drag-into-target context keeps the library's default coordinates.
 */
export function useDndSensors(
  activationDistance: number,
  sortable: boolean,
): SensorDescriptor<SensorOptions>[] {
  return useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: activationDistance },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortable ? sortableKeyboardCoordinates : undefined,
      // Space alone picks up, as the instruction says. Enter is the handle's
      // own key: on a launcher tile the handle is a link, which Enter opens.
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
      },
    }),
  );
}
