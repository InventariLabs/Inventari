import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { setOrganizationCountry } from "@/utils/formatters";

import AttestationPublicPage from "./AttestationPublicPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ token: "tok-ok" }),
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

const pending = {
  id: "resp-1",
  campaign_id: "camp-1",
  assignment_id: "asg-1",
  assignee_email: "anna@example.com",
  assignee_name: "Anna Kowalska",
  item_name: "Laptop A",
  serial_number: "SN-A",
  items: [
    {
      id: "item-1",
      response_id: "resp-1",
      assignment_id: "asg-1",
      item_id: "it-1",
      item_name: "Laptop A",
      serial_number: "SN-A",
      status: "PENDING" as const,
      dispute_type: null,
      dispute_reason: null,
    },
  ],
  status: "PENDING",
  responded_at: null,
  dispute_reason: null,
  dispute_type: null,
  email_sent_at: null,
  reminder_sent_at: null,
  created_at: "2026-08-01T00:00:00Z",
};

beforeEach(() => {
  server.use(
    http.get("/public/equipment/attestation/tok-ok", () =>
      HttpResponse.json(pending),
    ),
  );
});

/**
 * The public attestation page answers once and then shows the answer it
 * saved. The failures caught: a confirmation or report that went through
 * while the page keeps offering the buttons (a second answer would follow),
 * a report sent without the issue type or the reason chosen, and a Cancel
 * that sends one.
 */
describe("AttestationPublicPage — the answer it saves", () => {
  it("shows the confirmation once the server has it", async () => {
    server.use(
      http.post("/public/equipment/attestation/tok-ok/confirm", () =>
        HttpResponse.json({ ...pending, status: "CONFIRMED" }),
      ),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "I have this asset" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Yes, I have it" }),
    );

    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "I have this asset" }),
    ).not.toBeInTheDocument();
  });

  it("sends the report with its reason and shows it as reported", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.post(
        "/public/equipment/attestation/tok-ok/dispute",
        async ({ request }) => {
          body = (await request.json()) as typeof body;
          return HttpResponse.json({ ...pending, status: "DISPUTED" });
        },
      ),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Report Issue" }),
    );
    await userEvent.click(screen.getByRole("combobox", { name: /Issue Type/ }));
    await userEvent.click(
      await screen.findByRole("option", { name: /^Damaged/ }),
    );
    fireEvent.change(
      screen.getByPlaceholderText("Please describe the issue in detail…"),
      { target: { value: "The screen is cracked" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit Report" }));

    expect(await screen.findByText("Issue Reported")).toBeInTheDocument();
    expect(body).toMatchObject({
      dispute_type: "DAMAGED",
      reason: "The screen is cracked",
    });
    expect(
      screen.queryByRole("button", { name: "Submit Report" }),
    ).not.toBeInTheDocument();
  });

  it("marks the asset required and says why the report cannot be sent yet", async () => {
    const second = {
      ...pending.items[0],
      id: "item-2",
      assignment_id: "asg-2",
      item_id: "it-2",
      item_name: "Laptop B",
      serial_number: "SN-B",
    };
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () =>
        HttpResponse.json({ ...pending, items: [...pending.items, second] }),
      ),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Report Issue" }),
    );

    const asset = screen.getByRole("combobox", { name: /Select the asset/ });
    expect(asset).toHaveAttribute("aria-required", "true");
    expect(
      screen.getByRole("button", { name: "Submit Report" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Choose the asset, the problem type and add the details to send the report.",
      ),
    ).toBeInTheDocument();

    await userEvent.click(asset);
    await userEvent.click(
      await screen.findByRole("option", { name: /Laptop B/ }),
    );
    await userEvent.click(screen.getByRole("combobox", { name: /Issue Type/ }));
    await userEvent.click(
      await screen.findByRole("option", { name: /^Damaged/ }),
    );
    fireEvent.change(
      screen.getByPlaceholderText("Please describe the issue in detail…"),
      { target: { value: "The screen is cracked" } },
    );

    expect(screen.getByRole("button", { name: "Submit Report" })).toBeEnabled();
    expect(
      screen.queryByText(
        "Choose the asset, the problem type and add the details to send the report.",
      ),
    ).not.toBeInTheDocument();
  });

  it("keeps a 40-character serial whole on a desktop and inside the phone card", async () => {
    const serialNumber = "ABC/123-DEF/456-GHI/789-JKL/012-MNOPQRST";
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () =>
        HttpResponse.json({
          ...pending,
          items: [{ ...pending.items[0], serial_number: serialNumber }],
        }),
      ),
    );
    render(<AttestationPublicPage />);

    // `inline-block` moves the serial to a line of its own as one unit instead
    // of breaking it after a slash; `break-words` only splits it when the row
    // is narrower than it is, so it never runs past a phone card.
    const listed = await screen.findByText(`(${serialNumber})`);
    expect(listed).toHaveClass("inline-block", "max-w-full", "break-words");
    expect(listed).not.toHaveClass("whitespace-nowrap");
    // The 350px asset box broke this serial after "012-"; from `sm` the card
    // is wide enough to hold it whole, and the phone keeps its narrow sheet.
    expect(listed.closest(".max-w-md")).toHaveClass("sm:max-w-lg");
  });

  it("keeps the space between the asset name and its serial", async () => {
    render(<AttestationPublicPage />);

    // A leading space inside the inline block collapses where the serial
    // starts a line; the one before it survives whether the serial stays
    // beside the name or moves down whole.
    const listed = await screen.findByText("(SN-A)");
    expect(listed.textContent).toBe("(SN-A)");
    expect(listed.previousSibling?.textContent).toBe(" ");
  });

  it("keeps the one asset's 39-character serial whole on a desktop", async () => {
    const serialNumber = "ABC/123-DEF/456-GHI/789-JKL/012-MNOPQRS";
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () =>
        HttpResponse.json({
          ...pending,
          items: [],
          serial_number: serialNumber,
        }),
      ),
    );
    render(<AttestationPublicPage />);

    const serial = await screen.findByText(serialNumber);
    expect(serial).toHaveClass("inline-block", "max-w-full", "break-words");
    expect(serial).not.toHaveClass("whitespace-nowrap");
    expect(serial.closest(".max-w-md")).toHaveClass("sm:max-w-lg");
  });

  it("keeps the other assets open after a report on one of several", async () => {
    const second = {
      ...pending.items[0],
      id: "item-2",
      assignment_id: "asg-2",
      item_id: "it-2",
      item_name: "Laptop B",
      serial_number: "SN-B",
    };
    const reported = {
      ...pending,
      assignment_id: null,
      items: [
        {
          ...pending.items[0],
          status: "DISPUTED" as const,
          dispute_type: "DAMAGED",
          dispute_reason: "Screen cracked",
        },
        second,
      ],
    };
    server.use(
      http.post("/public/equipment/attestation/tok-ok/dispute", () =>
        HttpResponse.json(reported),
      ),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Report Issue" }),
    );
    await userEvent.click(screen.getByRole("combobox", { name: /Issue Type/ }));
    await userEvent.click(
      await screen.findByRole("option", { name: /^Damaged/ }),
    );
    fireEvent.change(
      screen.getByPlaceholderText("Please describe the issue in detail…"),
      { target: { value: "Screen cracked" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit Report" }));

    expect(
      await screen.findByText(/Your report is saved\. Assets you have not/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Issue Reported")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "I have this asset" }),
    ).toBeInTheDocument();
  });

  it("closes the report on Cancel and offers the two answers again", async () => {
    const reported = vi.fn();
    server.use(
      http.post("/public/equipment/attestation/tok-ok/dispute", () => {
        reported();
        return HttpResponse.json(pending);
      }),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Report Issue" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.getByRole("button", { name: "I have this asset" }),
    ).toBeInTheDocument();
    expect(reported).not.toHaveBeenCalled();
  });

  it("asks again after a server failure and shows the page once it answers", async () => {
    let attempts = 0;
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () => {
        attempts++;
        return attempts === 1
          ? HttpResponse.json({ detail: "boom" }, { status: 503 })
          : HttpResponse.json(pending);
      }),
    );
    render(<AttestationPublicPage />);

    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "I have this asset" }),
      ).toBeInTheDocument(),
    );
  });

  it("says a 429 is a pause, not a dead link, and lets the visitor retry", async () => {
    let attempts = 0;
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () => {
        attempts++;
        return attempts === 1
          ? HttpResponse.json(
              {
                detail: {
                  code: "RATE_LIMIT_EXCEEDED",
                  message: "Too many requests. Try again later.",
                  limit: "30 per 1 minute",
                },
              },
              { status: 429 },
            )
          : HttpResponse.json(pending);
      }),
    );
    render(<AttestationPublicPage />);

    expect(
      await screen.findByText("Too many requests. Try again later."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Link Not Found")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "I have this asset" }),
      ).toBeInTheDocument(),
    );
  });
});

/**
 * The deadline is spelled the way the organization's own screens spell it: a
 * holder following the emailed link has no session, so the response carries
 * the organization's country for the page to read dates by.
 */
describe("AttestationPublicPage — the deadline's date format", () => {
  afterEach(() => setOrganizationCountry(null));

  it.each([
    ["PL", "Please answer by 3 Jan 2026"],
    ["US", "Please answer by Jan 3, 2026"],
  ])("prints it for an organization in %s", async (country, sentence) => {
    server.use(
      http.get("/public/equipment/attestation/tok-ok", () =>
        HttpResponse.json({
          ...pending,
          organization_name: "Acme",
          organization_country: country,
          deadline_day: "2026-01-03",
        }),
      ),
    );
    render(<AttestationPublicPage />);

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });
});

describe("AttestationPublicPage — its foot", () => {
  it("names Inventari once, as a link to its website", async () => {
    const { container } = render(<AttestationPublicPage />);

    expect(
      await screen.findByRole("link", { name: "Inventari" }),
    ).toHaveAttribute("href", "https://inventari.app/?utm_source=public-page");
    expect(container.textContent?.match(/Powered by/g)).toHaveLength(1);
  });
});
