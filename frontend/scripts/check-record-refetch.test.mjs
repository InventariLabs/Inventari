// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findingsIn, isRecordPage } from "./check-record-refetch.mjs";

const page = (body, binding = "data: record, isError, error") => `
  export default function ThingDetailPage() {
    const { id } = useParams();
    const { ${binding} } = useThing(id);
    ${body}
  }
`;

const findings = (source) => findingsIn(source, "ThingDetailPage.tsx");

describe("check-record-refetch", () => {
  it.each([
    [
      "the failure alone",
      page(`if (isError) return <Failed />;
      return <Record of={record} />;`),
    ],
    [
      "the failure and not the not-found answer",
      page(`if (isError && !isNotFoundError(error)) return <Failed />;
      return <Record of={record} />;`),
    ],
    [
      "the error object",
      page(`if (error) return <Failed />;
      return <Record of={record} />;`),
    ],
    [
      "a constant built from the failure",
      page(`const failed = isError && !isNotFoundError(error);
      if (failed) return <Failed />;
      return <Record of={record} />;`),
    ],
    [
      "a status read off the error",
      page(`const status = statusOf(error);
      if (status === 500) return <Failed />;
      return <Record of={record} />;`),
    ],
    [
      "a ternary",
      page(
        `return <div>{isError ? <Failed /> : <Record of={record} />}</div>;`,
      ),
    ],
    [
      "a hidden block",
      page(`return <div>{!isError && <Record of={record} />}</div>;`),
    ],
    [
      "a query kept whole",
      `export function Thing() {
        const { id } = useParams();
        const thing = useThing(id);
        if (thing.isError) return <Failed />;
        return <Record of={thing.data} />;
      }`,
    ],
    [
      "a wrapper that draws the failure over cached data",
      `export default function ThingDetailPage() {
        const thing = useThing(useParams().id);
        return <QueryResult query={thing}>{draw}</QueryResult>;
      }`,
    ],
  ])("refuses a record page replaced on %s", (_, source) => {
    expect(findings(source)).not.toEqual([]);
  });

  it.each([
    [
      "asks for the record's absence",
      page(`if (isError && !record) return <Failed />;
      return <><Stale error={error} /><Record of={record} /></>;`),
    ],
    [
      "asks inside the branch that has no record",
      page(`if (!record) {
        if (isError) return <Failed />;
        return <Missing />;
      }
      return <Record of={record} />;`),
    ],
    [
      "asks only whether the first read failed",
      page(
        `if (isLoadingError && !isNotFoundError(error)) return <Failed />;
        return <Record of={record} />;`,
        "data: record, isLoadingError, error",
      ),
    ],
    [
      "draws the failure only where the record is missing",
      page(`return <div>{record ? <Record of={record} /> :
        isError ? <Failed /> : <Missing />}</div>;`),
    ],
    [
      "chooses among the record's own states beside an inline failure",
      page(`return <div>{isError && !record ? <Failed /> :
        record?.lines.length ? <Lines of={record} /> : <Empty />}</div>;`),
    ],
    [
      "only adds a line beside the record",
      page(`return <div>{isError ? <Stale /> : null}{isError && <Stale />}
        <Record of={record} /></div>;`),
    ],
    [
      "follows a query kept whole",
      `export function Thing() {
        const { id } = useParams();
        const thing = useThing(id);
        const record = thing.data;
        if (thing.isError && !record) return <Failed />;
        return <Record of={record} />;
      }`,
    ],
  ])("passes a page that %s", (_, source) => {
    expect(findings(source)).toEqual([]);
  });

  it("reads a page that takes its record from the address under any name", () => {
    expect(isRecordPage("PickupPage.tsx", page(""))).toBe(true);
    expect(isRecordPage("ThingDetailPage.tsx", "const x = 1;")).toBe(true);
  });

  it("leaves a list, which names no record, to the list's own rules", () => {
    expect(
      isRecordPage("ThingsPage.tsx", "const { data } = useThings();"),
    ).toBe(false);
  });
});
