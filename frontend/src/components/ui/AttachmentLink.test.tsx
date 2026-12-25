import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import { AttachmentLink } from "./AttachmentLink";

const OFFICE = "application/vnd.openxmlformats-officedocument";

describe("AttachmentLink", () => {
  it.each([
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "application/pdf",
    "text/plain",
  ])("marks nothing on %s, which a tab shows", (contentType) => {
    render(
      <AttachmentLink href="/uploads/a" name="a" contentType={contentType} />,
    );
    expect(screen.getByRole("link", { name: "a" })).toHaveAttribute(
      "target",
      "_blank",
    );
  });

  it.each([
    `${OFFICE}.wordprocessingml.document`,
    `${OFFICE}.spreadsheetml.sheet`,
    "application/vnd.ms-excel",
    "application/zip",
    "application/x-zip-compressed",
  ])("says %s downloads", (contentType) => {
    render(
      <AttachmentLink href="/uploads/a" name="a" contentType={contentType} />,
    );
    expect(screen.getByRole("link", { name: "a Download" })).toBeVisible();
  });

  it.each([
    ["/uploads/o/a.pdf", "a"],
    ["/uploads/o/a.png", "a"],
    ["https://files.example/manual", "a"],
    ["/uploads/o/a.XLSX", "a Download"],
    ["https://files.example/a.docx?v=2", "a Download"],
  ])("without a type reads the address %s as %j", (href, name) => {
    render(<AttachmentLink href={href} name="a" />);
    expect(screen.getByRole("link")).toHaveAccessibleName(name);
  });
});
