import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import WebhookDeliveryLogs from "./WebhookDeliveryLogs";

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["webhooks"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const HTML_PAGE = `<!doctype html><html><head><title>405</title></head><body>${"x".repeat(2000)}</body></html>`;

function mockDelivery(overrides: Record<string, unknown>) {
  server.use(
    http.get("*/webhooks/endpoints/:id/deliveries", () =>
      HttpResponse.json({
        items: [
          {
            id: "d-1",
            event_type: "item.created",
            payload_json: { id: "i-1" },
            status_code: null,
            response_body: null,
            error_message: null,
            attempt_number: 1,
            next_retry_at: null,
            delivery_status: "failed",
            created_at: "2026-08-20T20:34:11Z",
            ...overrides,
          },
        ],
        next_cursor: null,
        has_more: false,
      }),
    ),
  );
}

function renderLogs(isActive = true) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <WebhookDeliveryLogs webhookId="wh-1" isActive={isActive} />
    </QueryClientProvider>,
  );
}

describe("WebhookDeliveryLogs", () => {
  it("calls the target's own reply a reply, not our error", async () => {
    // A 405 with an HTML page is not rendered in full under "Error", which would send
    // whoever looked for the cause into someone else's page template.
    mockDelivery({ status_code: 405, error_message: HTML_PAGE });
    renderLogs();

    // The event type is server data, not a catalogue key.
    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(screen.getByText("Response from the target")).toBeInTheDocument();
    expect(screen.queryByText("Error")).not.toBeInTheDocument();
    expect(screen.getByText("shortened")).toBeInTheDocument();
    expect(screen.queryByText(HTML_PAGE)).not.toBeInTheDocument();
  });

  it("keeps a long event name, its code and its time on the card", async () => {
    const event = `webhook.${"n".repeat(70)}`;
    mockDelivery({ event_type: event, status_code: 200 });
    renderLogs();

    const label = await screen.findByText(event);
    expect(label).toHaveClass("row-name");
    const row = label.closest("button")!;
    expect(row).toHaveClass("flex-wrap", "max-w-full");
    expect(row).toHaveTextContent("HTTP 200");
  });

  it.each([
    [
      "item.updated",
      { item: { name: "Flour" }, changes: { quantity: 7 } },
      "Flour · Quantity now: 7 · Attempt 2",
    ],
    [
      "item.used",
      { item: { name: "Flour", quantity: "0.500" }, quantity: "2.500" },
      "Flour · Removed: 2.5 · Attempt 2",
    ],
    [
      "item.disposed",
      { item: { name: "Flour", quantity: "0.500" }, quantity: "2.500" },
      "Flour · Removed: 2.5 · Attempt 2",
    ],
    [
      "module.event",
      { item_name: "Flour", quantity: 3 },
      "Flour · Quantity: 3 · Attempt 2",
    ],
    [
      "item.updated",
      { item: { name: "Flour" }, changes: { name: "Flour", brand: null } },
      "Flour · Changed: name, brand · Attempt 2",
    ],
    ["item.deleted", { item_id: "i-1" }, "Attempt 2"],
  ])("says on a %s row which change it is and which try", async (...row) => {
    const [event, data, line] = row;
    mockDelivery({
      event_type: event,
      payload_json: { data },
      attempt_number: 2,
      delivery_status: "pending_retry",
    });
    renderLogs();

    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("lists an event missed while off as not sent, with no try to count", async () => {
    mockDelivery({
      delivery_status: "missed",
      attempt_number: 0,
      payload_json: { data: { item: { name: "Flour" } } },
    });
    renderLogs();

    fireEvent.click(await screen.findByText("Not sent"));

    expect(screen.getByText("Flour")).toBeInTheDocument();
    expect(screen.queryByText(/attempt/i)).toBeNull();
    expect(screen.getByText(/so it was never sent/i)).toBeInTheDocument();
    expect(screen.queryByText("Failed")).toBeNull();
  });

  it("does not call a retry in flight a failure", async () => {
    mockDelivery({ delivery_status: "retrying" });
    renderLogs();

    expect(await screen.findByText("Pending retry")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).toBeNull();
  });

  it("still calls our own failure an error", async () => {
    // No status code means the request never got an answer — a timeout, a
    // refused connection: that one is ours.
    mockDelivery({
      status_code: null,
      error_message: "Connection timed out",
    });
    renderLogs();

    // The event type is server data, not a catalogue key.
    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("Connection timed out")).toBeInTheDocument();
    expect(
      screen.queryByText("Response from the target"),
    ).not.toBeInTheDocument();
  });
  it("words a cause of ours from its code, not from the stored English sentence", async () => {
    mockDelivery({
      status_code: null,
      error_message: "Timeout after 5s",
      error_cause: "timeout",
    });
    renderLogs();

    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(
      screen.getByText(
        "The target did not answer within the endpoint's timeout.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Timeout after 5s")).not.toBeInTheDocument();
  });

  it("words a refused address from its code too", async () => {
    mockDelivery({
      status_code: null,
      error_message:
        "This address (127.0.0.1) is not publicly routable or is reserved for protocol infrastructure, so the server refuses to call it.",
      error_cause: "url_private",
      error_cause_values: { host: "127.0.0.1" },
    });
    renderLogs();

    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(
      screen.getByText(
        /This address \(127\.0\.0\.1\) is not publicly routable.*WEBHOOKS_ALLOW_PRIVATE_NETWORKS/,
      ),
    ).toBeInTheDocument();
  });

  it("names the address a rebinding refusal resolved to", async () => {
    mockDelivery({
      status_code: null,
      error_message: "stored english sentence",
      error_cause: "url_rebinding",
      error_cause_values: { host: "hook.example", resolved: "10.0.0.9" },
    });
    renderLogs();

    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(
      screen.getByText(/'hook\.example'.*\(10\.0\.0\.9\)/),
    ).toBeInTheDocument();
  });

  it("gives a reason when the target refused with an empty body", async () => {
    // The row carried only "Failed - HTTP 500" and the payload: the Error block
    // is drawn from the stored text, and an empty body stored none.
    mockDelivery({ status_code: 500, error_message: null });
    renderLogs();

    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(
      screen.getByText(/The target answered HTTP 500 with no body/),
    ).toBeInTheDocument();
  });

  it("announces that a row opens, and that it has", async () => {
    // The only sign a row was clickable was that it is a button; the state
    // it toggles is now spoken too, for readers who do not see the chevron.
    mockDelivery({ status_code: 500, error_message: "boom" });
    renderLogs();

    const row = await screen.findByRole("button", { expanded: false });
    fireEvent.click(row);

    expect(screen.getByRole("button", { expanded: true })).toBe(row);
  });

  it("tells two retries in the same minute apart", async () => {
    // Four attempts all read "20.08.2026, 20:34" — the log is read for the
    // order between them, and the format hid it. The assertion pins the
    // seconds (":34:11"), not the hour, so it holds in any host timezone.
    mockDelivery({
      status_code: 500,
      error_message: "boom",
      created_at: "2026-08-20T20:34:11Z",
    });
    renderLogs();

    expect(await screen.findByText(/:34:11/)).toBeInTheDocument();
  });

  it("dates the row with the attempt that answered, not the enqueue", async () => {
    // A retry answering 54 seconds after the enqueue wears the time of its own
    // attempt, not the enqueue time, so no success is stamped before the event it describes.
    mockDelivery({
      status_code: 200,
      error_message: null,
      created_at: "2026-08-20T20:05:10Z",
      last_attempt_at: "2026-08-20T20:06:04Z",
    });
    renderLogs();

    expect(await screen.findByText(/:06:04/)).toBeInTheDocument();
    expect(screen.queryByText(/:05:10/)).not.toBeInTheDocument();
  });

  it("shows the delivery id the receiver saw", async () => {
    // Matching a history row against the receiver's log needs the id the
    // receiver printed, not the row's database key.
    mockDelivery({
      status_code: 500,
      error_message: "boom",
      delivery_id: "550e8400-e29b-41d4-a716-446655440000",
    });
    renderLogs();

    // The event type is server data, not a catalogue key.
    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(screen.getByText(/Delivery ID/)).toBeInTheDocument();
    expect(
      screen.getByText("550e8400-e29b-41d4-a716-446655440000"),
    ).toBeInTheDocument();
  });

  it("signs an abandonment as ours, with the reason, when no attempt got an answer", async () => {
    mockDelivery({
      status_code: null,
      response_body: null,
      error_message: null,
      abandon_reason: "circuit_breaker",
      delivery_status: "failed",
    });
    renderLogs();

    // The event type is server data, not a catalogue key.
    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(
      screen.getByText("Abandoned by Inventari — the target never answered"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This endpoint was switched off automatically after repeated failures.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Response from the target"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/HTTP \d+/)).not.toBeInTheDocument();
  });

  it("keeps the target's answer on a delivery the breaker abandoned", async () => {
    mockDelivery({
      status_code: 500,
      response_body: "upstream exploded",
      error_message: "upstream exploded",
      abandon_reason: "circuit_breaker",
      delivery_status: "failed",
    });
    renderLogs();

    // The event type is server data, not a catalogue key.
    // not-an-i18n-key
    fireEvent.click(await screen.findByText(/^item\.created$/));

    expect(screen.getByText("HTTP 500")).toBeInTheDocument();
    expect(screen.getByText("Response from the target")).toBeInTheDocument();
    expect(screen.getAllByText("upstream exploded").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Abandoned by Inventari — it stopped retrying after the target's answer",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/never answered/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "This endpoint was switched off automatically after repeated failures.",
      ),
    ).toBeInTheDocument();
  });

  it("offers a retry instead of saying there are no deliveries when the log failed", async () => {
    server.use(
      http.get("*/webhooks/endpoints/:id/deliveries", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
    renderLogs();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/no deliveries/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeVisible();
  });
});

describe("WebhookDeliveryLogs — paging and failure", () => {
  function pagedHandler() {
    const asked: (string | null)[] = [];
    server.use(
      http.get("*/webhooks/endpoints/:id/deliveries", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        asked.push(cursor);
        const second = cursor === "c2";
        return HttpResponse.json({
          items: [
            {
              id: second ? "d-2" : "d-1",
              event_type: second ? "item.updated" : "item.created",
              payload_json: {},
              status_code: 200,
              response_body: null,
              error_message: null,
              attempt_number: 1,
              next_retry_at: null,
              delivery_status: "success",
              created_at: "2026-08-20T20:34:11Z",
            },
          ],
          next_cursor: second ? null : "c2",
          has_more: !second,
        });
      }),
    );
    return asked;
  }

  it("walks forward and back through the pages without losing its place", async () => {
    // Going back must reuse the cursor that produced the previous page; a
    // reader who pressed Previous landed on the first page every time.
    const asked = pagedHandler();
    renderLogs();

    expect(await screen.findByText(/^item\.created$/)).toBeInTheDocument();
    const next = screen.getByRole("button", { name: /next/i });
    const prev = screen.getByRole("button", { name: /previous|prev/i });
    expect(prev).toBeDisabled();

    fireEvent.click(next);
    expect(await screen.findByText(/^item\.updated$/)).toBeInTheDocument();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(next).toBeDisabled();

    fireEvent.click(prev);
    expect(await screen.findByText(/^item\.created$/)).toBeInTheDocument();
    expect(screen.getByText("Page 1")).toBeInTheDocument();
    expect(asked[0]).toBeNull();
    expect(asked).toContain("c2");
  });

  it("offers a retry when the log could not be read, and shows it afterwards", async () => {
    let attempts = 0;
    server.use(
      http.get("*/webhooks/endpoints/:id/deliveries", () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ detail: "boom" }, { status: 500 })
          : HttpResponse.json({
              items: [],
              next_cursor: null,
              has_more: false,
            });
      }),
    );
    renderLogs();
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByText("No deliveries yet")).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("says that events are skipped, not queued, while the endpoint is off", async () => {
    mockDelivery({});
    renderLogs(false);

    expect(
      await screen.findByText(
        /are not sent, and Reactivate does not send them later/i,
      ),
    ).toBeInTheDocument();
  });

  it("stays quiet about skipped events while the endpoint is on", async () => {
    mockDelivery({});
    renderLogs(true);

    await screen.findByText(/^item\.created$/);
    expect(
      screen.queryByText(
        /are not sent, and Reactivate does not send them later/i,
      ),
    ).toBeNull();
  });
});
