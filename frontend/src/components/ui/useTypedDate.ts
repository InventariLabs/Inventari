import { useEffect, useRef, useState } from "react";
import { typedDate } from "@/utils/typedDate";
import { REFUSED_DATE } from "./refusedDate";

interface Draft {
  text: string;
  /** The field's values this text still stands over; any other drops it. */
  over: string[];
  problem?: string;
}

interface UseTypedDateOptions {
  value: string;
  /** The value as the field writes it; back at it, nothing is typed. */
  shown: string;
  onChange: (value: string) => void;
  required?: boolean;
  /** What the field says under text that names no day. */
  unreadable: string;
  /** Why the field refuses a day it can read; undefined where it takes it. */
  refusal: (iso: string) => string | undefined;
}

/**
 * The text in a date field between the typing and the day it names, which the
 * field reads on Enter or when it is left. Text that is no accepted day stays
 * with its reason, and the wrong date is never handed on: a required field turns
 * empty, so the form's own check refuses it, and an optional one keeps the date
 * it had, so a slip of the finger does not erase it. A save stops at it
 * (`refusedDate.ts`). Text the field comes to accept, as its range moves, is
 * taken.
 */
export function useTypedDate({
  value,
  shown,
  onChange,
  required,
  unreadable,
  refusal,
}: UseTypedDateOptions) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const standing = draft?.over.includes(value) ? draft : null;
  const problem = standing?.problem;

  // A form that submits natively stops at the field, as at an empty required one.
  useEffect(() => {
    inputRef.current?.setCustomValidity(problem ?? "");
  }, [problem]);

  const kept = standing?.problem ? typedDate(standing.text) : null;
  const takenNow = kept && !refusal(kept) ? kept : null;
  useEffect(() => {
    if (!takenNow) return;
    setDraft(null);
    onChange(takenNow);
  }, [takenNow, onChange]);

  const draftOf = (text: string): Draft => ({
    text,
    over: required ? [value, ""] : [value],
  });

  return {
    inputRef,
    text: standing?.text,
    problem,
    /** On the box while it refuses, so that a save can find it. */
    mark: { [REFUSED_DATE]: problem ? true : undefined },
    type: (text: string) => setDraft(text === shown ? null : draftOf(text)),
    drop: () => setDraft(null),
    commit: () => {
      if (!standing) return;
      const empty = standing.text.trim() === "";
      const day = empty ? "" : typedDate(standing.text);
      const wrong = day === null ? unreadable : day && refusal(day);
      if (day === null || wrong) {
        setDraft({ ...draftOf(standing.text), problem: wrong || unreadable });
        if (required && value) onChange("");
        return;
      }
      setDraft(null);
      if (day !== value) onChange(day);
    },
  };
}
