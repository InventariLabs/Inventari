import { useEffect, useRef, useState } from "react";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import { todayInZone } from "@/utils/zonedDay";
import type {
  InspectionResult,
  InspectionTerm,
} from "@/modules/equipment/api/equipment_inspections";

/** The performer every chosen term usually has, or nothing when they differ. */
function commonPerformer(terms: readonly InspectionTerm[]): string {
  const [first] = terms;
  const usual = first?.usual_performer ?? "";
  return terms.every((term) => (term.usual_performer ?? "") === usual)
    ? usual
    : "";
}

/** What the record form holds, and whether any of it is the reader's work. */
export function useRecordForm(terms: readonly InspectionTerm[]) {
  const timezone = useOrganizationTimezone();
  const today = todayInZone(timezone);
  // No preselected result: a failed inspection saved as passed would leave
  // the asset in use.
  const [result, setResult] = useState<InspectionResult | "">("");
  const [performedAt, setPerformedAt] = useState(today);
  const [cost, setCost] = useState("");
  const [performedBy, setPerformedBy] = useState(() => commonPerformer(terms));
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const dateTouched = useRef(false);

  useEffect(() => {
    if (!dateTouched.current) setPerformedAt(todayInZone(timezone));
  }, [timezone]);

  const dirty =
    result !== "" ||
    performedAt !== today ||
    cost !== "" ||
    performedBy !== commonPerformer(terms) ||
    note.trim() !== "" ||
    file !== null;

  return {
    result,
    setResult,
    performedAt,
    setPerformedAt: (day: string) => {
      dateTouched.current = true;
      setPerformedAt(day);
    },
    cost,
    setCost,
    performedBy,
    setPerformedBy,
    note,
    setNote,
    file,
    setFile,
    today,
    dirty,
  };
}
