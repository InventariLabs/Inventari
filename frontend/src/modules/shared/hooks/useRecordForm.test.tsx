import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { PageSaveProvider, usePageSave } from "@/module-sdk";
import { useFormGuardStore } from "@/store/formGuardStore";
import {
  useRecordForm,
  useRecordFormPart,
  useRecordSheetForm,
} from "./useRecordForm";

interface Place {
  id: string;
  name: string;
  note: string;
}

const read = ({ name, note }: Place) => ({ name, note });
const shelf: Place = { id: "a", name: "Shelf A", note: "cold" };
const guarded = () => useFormGuardStore.getState().dirtyForm;

const renderForm = () =>
  renderHook(
    ({ record, open }: { record: Place; open: boolean }) =>
      useRecordForm(
        { identity: open ? record.id : null, record, read },
        "The place",
      ),
    { initialProps: { record: shelf, open: true } },
  );

describe("useRecordForm", () => {
  it("keeps the typed field and lets the others follow a refetch", () => {
    const { result, rerender } = renderForm();
    act(() => result.current.setField("note", "warm"));

    rerender({
      record: { ...shelf, name: "Shelf B", note: "dry" },
      open: true,
    });

    expect(result.current.fields).toEqual({ name: "Shelf B", note: "warm" });
    expect(result.current.changed).toEqual({ note: "warm" });
  });

  it("counts nothing as changed when a refetch brings what was typed", () => {
    const { result, rerender } = renderForm();
    act(() => result.current.setField("note", "warm"));
    rerender({ record: { ...shelf, note: "warm" }, open: true });
    expect(result.current.isDirty).toBe(false);
  });

  it("starts anew for another record, never showing one with the other's text", () => {
    const seen: string[] = [];
    const { result, rerender } = renderHook(
      ({ record }) => {
        const form = useRecordForm(
          { identity: record.id, record, read },
          "The place",
        );
        seen.push(`${record.id}:${form.fields.note}`);
        return form;
      },
      { initialProps: { record: shelf } },
    );
    act(() => result.current.setField("note", "warm"));

    rerender({ record: { id: "b", name: "Shelf B", note: "dry" } });

    expect(result.current.fields).toEqual({ name: "Shelf B", note: "dry" });
    expect(seen).not.toContain("b:warm");
  });

  it("starts anew when the same record is opened again", () => {
    const { result, rerender } = renderForm();
    act(() => result.current.setField("note", "warm"));

    rerender({ record: shelf, open: false });
    expect(result.current.isDirty).toBe(false);

    rerender({ record: shelf, open: true });
    expect(result.current.fields.note).toBe("cold");
  });

  it("registers the change with the leave guard and withdraws it", () => {
    const { result } = renderForm();
    expect(guarded()).toBeNull();
    act(() => result.current.setField("note", "warm"));
    expect(guarded()).toBe("The place");
    act(() => result.current.setField("note", "cold"));
    expect(guarded()).toBeNull();
  });

  it("keeps what is typed past a save as the only change", () => {
    const { result } = renderForm();
    act(() => result.current.setField("name", "Shelf B"));
    const sent = result.current.fields;
    act(() => result.current.setField("note", "warm"));

    act(() => result.current.markSaved(sent));

    expect(result.current.fields).toEqual({ name: "Shelf B", note: "warm" });
    expect(result.current.changed).toEqual({ note: "warm" });
  });

  it("shows the stored value of a save reduced to it, but not over newer typing", () => {
    const { result } = renderForm();
    act(() => result.current.setField("name", " Shelf A "));
    act(() => result.current.markSaved(result.current.fields));
    act(() => result.current.setField("note", "warm"));

    act(() => result.current.takeStored());

    expect(result.current.fields).toEqual({ name: "Shelf A", note: "warm" });
  });

  it("ignores a save that answers once another record is open", () => {
    const { result, rerender } = renderForm();
    act(() => result.current.setField("note", "warm"));
    const { markSaved, setField, fields } = result.current;
    rerender({ record: { id: "b", name: "Shelf B", note: "dry" }, open: true });

    act(() => {
      markSaved(fields);
      setField("name", "Shelf A");
    });

    expect(result.current.fields.name).toBe("Shelf B");
    expect(result.current.isDirty).toBe(false);
  });
});

describe("useRecordSheetForm", () => {
  it("asks before it closes over a change", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useRecordSheetForm(
        { identity: shelf.id, record: shelf, read },
        onClose,
        "The place",
      ),
    );
    act(() => result.current.setField("note", "warm"));

    act(() => result.current.discard.requestClose());

    expect(onClose).not.toHaveBeenCalled();
    expect(result.current.discard.dialogProps.open).toBe(true);
    expect(guarded()).toBe("The place");
  });
});

describe("useRecordFormPart", () => {
  it("hands its change to the page's one Save", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(
      () => ({
        page: usePageSave(),
        form: useRecordFormPart(
          { identity: shelf.id, record: shelf, read },
          "place",
          save,
        ),
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <PageSaveProvider>{children}</PageSaveProvider>
        ),
      },
    );
    expect(result.current.page.dirty).toBe(false);

    act(() => result.current.form.setField("note", "warm"));
    expect(result.current.page.dirty).toBe(true);

    await act(() => result.current.page.saveAll());
    expect(save).toHaveBeenCalledOnce();
  });
});
