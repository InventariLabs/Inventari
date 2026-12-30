import { useDiscardGuard, useFormGuard, usePageSavePart } from "@/module-sdk";
import { useRecordFields } from "@/modules/shared/hooks/useRecordFields";

/**
 * The shared mechanism of an edit form: `useRecordFields` with its changed flag
 * registered where the question before leaving is asked. One hook per place a
 * form can stand; a page whose cards share one guard takes `useRecordFields`
 * and arms it itself.
 */
interface RecordFormOptions<R, F extends object> {
  /** Which record is edited; null while there is none or the form is closed. */
  identity: string | null;
  /** The stored record, by a reference that changes only with its content. */
  record: R;
  read: (record: R) => F;
}

/** A form on the page: navigation asks before it leaves typed work. */
export function useRecordForm<R, F extends object>(
  { identity, record, read }: RecordFormOptions<R, F>,
  guardLabel: string,
) {
  const form = useRecordFields(record, read, identity);
  useFormGuard(form.isDirty, guardLabel);
  return form;
}

/** A form in a sheet or dialog: `discard` is its `useDiscardGuard`. */
export function useRecordSheetForm<R, F extends object>(
  { identity, record, read }: RecordFormOptions<R, F>,
  onClose: () => void,
  guardLabel: string,
) {
  const form = useRecordFields(record, read, identity);
  const discard = useDiscardGuard(form.isDirty, onClose, guardLabel);
  return { ...form, discard };
}

/** A section of a page with one Save, whose save bar asks for all of them. */
export function useRecordFormPart<R, F extends object>(
  { identity, record, read }: RecordFormOptions<R, F>,
  partKey: string,
  save: () => Promise<void>,
) {
  const form = useRecordFields(record, read, identity);
  usePageSavePart(partKey, form.isDirty, save);
  return form;
}
