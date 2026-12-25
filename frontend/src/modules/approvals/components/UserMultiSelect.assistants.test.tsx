import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { RequesterScopeField } from "./RequesterScopeField";
import { UserMultiSelect } from "./UserMultiSelect";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";

const members = [
  { id: "u-1", email: "ewa@example.com", full_name: "Ewa", role: "manager" },
  {
    id: "as-1",
    email: "1f2e@assistant.invalid",
    full_name: "n8n (assistant)",
    role: "user",
    is_assistant: true,
  },
];

const wrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

/** The open picker, once the member list has arrived. */
async function openPicker(add: string, title: string) {
  fireEvent.click(screen.getByRole("button", { name: add }));
  const picker = screen.getByRole("dialog", { name: title });
  await within(picker).findByText("Ewa");
  return picker;
}

describe("picking people — assistants", () => {
  beforeEach(() => {
    server.use(
      // As the server answers: assistants only to whoever asks for them.
      http.get("/api/v1/users/org-members", ({ request }) => {
        const all =
          new URL(request.url).searchParams.get("include_assistants") ===
          "true";
        return HttpResponse.json(
          onePage(members.filter((m) => all || !m.is_assistant)),
        );
      }),
      http.get("/api/v1/roles", () => HttpResponse.json(onePage([]))),
    );
  });

  it("never offers one as an approver", async () => {
    render(<UserMultiSelect selectedUserIds={[]} onChange={vi.fn()} />, {
      wrapper: wrapper(),
    });
    const picker = await openPicker("Add Approver", "Select Approvers");
    expect(within(picker).queryByText("n8n (assistant)")).toBeNull();
  });

  it("offers one as a requester, without its placeholder address", async () => {
    const onChange = vi.fn();
    render(
      <RequesterScopeField
        value={{ everyone: false, user_ids: [], role_ids: [] }}
        onChange={onChange}
      />,
      { wrapper: wrapper() },
    );
    const picker = await openPicker("Add person", "Select people");
    expect(within(picker).queryByText(/assistant\.invalid/)).toBeNull();
    fireEvent.click(within(picker).getByText("n8n (assistant)"));
    expect(onChange).toHaveBeenCalledWith({
      everyone: false,
      user_ids: ["as-1"],
      role_ids: [],
    });
  });
});
