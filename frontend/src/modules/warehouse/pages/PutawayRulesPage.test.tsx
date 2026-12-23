import React, { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { settle } from "@/test/time";
import { act, render, screen, waitFor } from "@/test/utils";
import { server } from "@/test/mocks/server";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import PutawayRulesPage from "./PutawayRulesPage";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";

// This screen hides its actions from an account that cannot use them,
// so a spec about the actions has to say who is looking at them.
beforeEach(() => {
  signInWith(["warehouse:read", "warehouse:write"]);
});

afterEach(() => {
  signOut();
});

const createMutateMock = vi.hoisted(() => vi.fn());
const updateMutateMock = vi.hoisted(() => vi.fn());
const deleteMutateMock = vi.hoisted(() => vi.fn());
const dialogSubmitRef = vi.hoisted<{
  current: ((data: unknown) => void) | null;
}>(() => ({ current: null }));

const putawayRulesFixture = vi.hoisted(() => ({ data: [] as unknown[] }));

vi.mock("@/modules/warehouse/hooks/usePutawayRules", () => ({
  usePutawayRules: () => ({
    data: putawayRulesFixture.data,
    isLoading: false,
  }),
  useCreatePutawayRule: () => ({
    mutate: createMutateMock,
    isPending: false,
  }),
  useUpdatePutawayRule: () => ({
    mutate: updateMutateMock,
    isPending: false,
  }),
  useDeletePutawayRule: () => ({
    mutate: deleteMutateMock,
    isPending: false,
  }),
}));

vi.mock("@/modules/warehouse/components/SilencedHomeShelves", () => ({
  SilencedHomeShelves: () => null,
}));

vi.mock("@/hooks/useConfirm", () => ({
  useConfirm: () => ({ confirm: vi.fn(), confirmDialogProps: {} }),
}));

interface DialogStubProps {
  open: boolean;
  rule?: unknown;
  onClose: () => void;
  onSubmit: (data: unknown) => void;
  isPending: boolean;
  serverError?: string | null;
  onDraftChange?: () => void;
}

vi.mock("@/modules/warehouse/components/PutawayRuleEditorDialog", () => ({
  PutawayRuleEditorDialog: (props: DialogStubProps) => {
    dialogSubmitRef.current = props.onSubmit;
    return props.open ? (
      <div data-testid="putaway-dialog">
        {props.serverError ?? "no-server-error"}
        <button type="button" onClick={props.onDraftChange}>
          change the form
        </button>
      </div>
    ) : null;
  },
}));

function HeaderHarness({ children }: { children: React.ReactNode }) {
  const [headerData, setHeaderData] = useState<PageHeaderData>({});

  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {headerData.actions ? <div>{headerData.actions}</div> : null}
      {children}
    </PageHeaderContext.Provider>
  );
}

async function renderWithHeader(ui: React.ReactElement) {
  let result: ReturnType<typeof render> | undefined;
  await act(async () => {
    result = render(<HeaderHarness>{ui}</HeaderHarness>);
  });
  return result!;
}

const validPayload = {
  product_template_id: null,
  category_id: null,
  context_tag: "cold_xyz",
  location_type_code: null,
  target_location_id: "loc-1",
  priority: 100,
  is_active: true,
};

const structuredError = {
  isAxiosError: true,
  response: {
    data: {
      detail: {
        code: "VALIDATION_ERROR",
        message:
          "Unknown context tag 'nope' — it must match a context_tag defined on an existing category",
      },
    },
  },
};

describe("PutawayRulesPage server error surfacing", () => {
  beforeEach(() => {
    createMutateMock.mockReset();
    updateMutateMock.mockReset();
    deleteMutateMock.mockReset();
    dialogSubmitRef.current = null;
  });

  it("keeps the dialog open and shows the 400 message when the backend rejects the rule", async () => {
    createMutateMock.mockImplementation(
      (_data: unknown, opts: { onError?: (e: unknown) => void }) => {
        opts.onError?.(structuredError);
      },
    );

    await renderWithHeader(<PutawayRulesPage />);

    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(screen.getByTestId("putaway-dialog")).toBeInTheDocument();

    await act(async () => {
      dialogSubmitRef.current?.(validPayload);
    });

    await waitFor(() =>
      expect(
        screen.getByText(/Unknown context tag 'nope'/),
      ).toBeInTheDocument(),
    );
  });

  it("drops the backend's refusal when the form changes", async () => {
    createMutateMock.mockImplementation(
      (_data: unknown, opts: { onError?: (e: unknown) => void }) => {
        opts.onError?.(structuredError);
      },
    );

    await renderWithHeader(<PutawayRulesPage />);

    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));
    await act(async () => {
      dialogSubmitRef.current?.(validPayload);
    });
    expect(screen.getByText(/Unknown context tag 'nope'/)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "change the form" }),
    );

    expect(screen.queryByText(/Unknown context tag/)).not.toBeInTheDocument();
  });

  it("closes the dialog and clears the error on a successful save", async () => {
    createMutateMock.mockImplementation(
      (_data: unknown, opts: { onSuccess?: () => void }) => {
        opts.onSuccess?.();
      },
    );

    await renderWithHeader(<PutawayRulesPage />);

    await userEvent.click(screen.getByRole("button", { name: "Add rule" }));

    await act(async () => {
      dialogSubmitRef.current?.(validPayload);
    });

    await waitFor(() =>
      expect(screen.queryByTestId("putaway-dialog")).not.toBeInTheDocument(),
    );
  });

  it("reads the locations through the module-data policy, not the raw list", async () => {
    // Every location this organization has belongs to a module. With the
    // policy off the scoped query comes back empty, and the honest answer is
    // "your locations are hidden by the policy" — not a rules table over a
    // dead form.
    server.use(
      http.get("/api/v1/locations", ({ request }) => {
        const scoped =
          new URL(request.url).searchParams.get("exclude_module_contexts") ===
          "true";
        return HttpResponse.json(
          onePage(
            scoped
              ? []
              : [
                  {
                    id: "loc-rack",
                    name: "Server Rack",
                    context_tag: "equipment",
                  },
                ],
          ),
        );
      }),
    );

    await renderWithHeader(<PutawayRulesPage />);

    // StorageRequired's settled state: scoped came back empty while the raw
    // list has locations the policy keeps out of view.
    expect(
      await screen.findByText("Some locations are hidden"),
    ).toBeInTheDocument();
  });
});

describe("PutawayRulesPage — what a rule matches", () => {
  it("names a category group and a storage type, not their codes", async () => {
    putawayRulesFixture.data = [
      {
        id: "r1",
        organization_id: "o1",
        product_template_id: null,
        category_id: null,
        context_tag: "equipment",
        location_type_code: "FRIDGE",
        target_location_id: "loc-1",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        target_location_name: "Shelf",
        target_location_active: true,
      },
    ];
    server.use(
      http.get("/api/v1/locations", () =>
        HttpResponse.json(onePage([{ id: "loc-1", name: "Shelf" }])),
      ),
      http.get("/api/v1/categories", () =>
        HttpResponse.json(
          onePage([
            { id: "c1", name: "Laptop", context_tag: "equipment" },
            { id: "c2", name: "Monitor", context_tag: "equipment" },
          ]),
        ),
      ),
      http.get("/api/v1/location-types", () =>
        HttpResponse.json(
          onePage([{ id: "t1", type_code: "FRIDGE", name: "Cold cabinet" }]),
        ),
      ),
    );

    await renderWithHeader(<PutawayRulesPage />);

    expect(await screen.findByText(/Laptop, Monitor/)).toHaveTextContent(
      /Type: Cold cabinet/,
    );
  });

  it.each([
    ["the lookups hold neither", () => HttpResponse.json(onePage([]))],
    [
      "the lookups fail",
      () => HttpResponse.json({ detail: "boom" }, { status: 500 }),
    ],
  ])("shows no code or id where %s", async (_case, answer) => {
    putawayRulesFixture.data = [
      {
        id: "r1",
        organization_id: "o1",
        product_template_id: "aaaaaaaa-0000-0000-0000-000000000001",
        category_id: "bbbbbbbb-0000-0000-0000-000000000001",
        context_tag: "equipment",
        location_type_code: "FRIDGE",
        target_location_id: "loc-1",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        target_location_name: "Shelf",
        target_location_active: true,
      },
    ];
    server.use(
      http.get("/api/v1/locations", () =>
        HttpResponse.json(onePage([{ id: "loc-1", name: "Shelf" }])),
      ),
      http.get("/api/v1/categories", answer),
      http.get("/api/v1/location-types", answer),
    );

    await renderWithHeader(<PutawayRulesPage />);

    const matches = await screen.findByText(/Type: name not available/);
    await settle();
    expect(matches).toHaveTextContent(/group: name not available/i);
    expect(matches).not.toHaveTextContent(/equipment|FRIDGE|aaaa|bbbb/);
  });
});

describe("PutawayRulesPage with no rules", () => {
  it("does not tell an account that only reads to add one", async () => {
    signInWith(["warehouse:read"]);
    putawayRulesFixture.data = [];
    server.use(
      http.get("/api/v1/locations", () =>
        HttpResponse.json(onePage([{ id: "loc-1", name: "Shelf" }])),
      ),
    );

    await renderWithHeader(<PutawayRulesPage />);

    expect(
      await screen.findByText("Nothing is routed automatically yet."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Add a rule/)).toBeNull();
  });
});

describe("PutawayRulesPage — inactive target mark", () => {
  it("marks a rule whose target can no longer take goods", async () => {
    putawayRulesFixture.data = [
      {
        id: "r1",
        organization_id: "o1",
        product_template_id: null,
        category_id: "c1",
        context_tag: null,
        location_type_code: null,
        target_location_id: "loc-1",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        category_name: "Paints",
        target_location_name: "Old Shelf",
        target_location_active: false,
      },
      {
        id: "r2",
        organization_id: "o1",
        product_template_id: null,
        category_id: "c2",
        context_tag: null,
        location_type_code: null,
        target_location_id: "loc-2",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        category_name: "Glues",
        target_location_name: "Live Shelf",
        target_location_active: true,
      },
    ];
    await renderWithHeader(<PutawayRulesPage />);

    // The parked rule says so next to its target; the live one stays clean.
    const marks = await screen.findAllByText("Location inactive");
    expect(marks).toHaveLength(1);
  });

  it("says a rule reaches further than the shelf it names", async () => {
    // The row prints the head of the rule's list. Without a word about the
    // rest, a rule with one shelf and a rule with three read identically,
    // and the whole point of the list is invisible from the page that
    // manages it.
    putawayRulesFixture.data = [
      {
        id: "r1",
        organization_id: "o1",
        product_template_id: null,
        category_id: "c1",
        context_tag: null,
        location_type_code: null,
        target_location_id: "loc-1",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        category_name: "Paints",
        target_location_name: "First Shelf",
        target_location_active: true,
        locations: [
          { location_id: "loc-1", position: 0, location_name: "First Shelf" },
          { location_id: "loc-2", position: 1, location_name: "Second Shelf" },
          { location_id: "loc-3", position: 2, location_name: "Third Shelf" },
        ],
      },
    ];
    await renderWithHeader(<PutawayRulesPage />);

    expect(
      await screen.findByText(/\+2 more shelves if it is full/),
    ).toBeInTheDocument();
  });

  it("names why a shelf of a rule is held back, whichever shelf it is", async () => {
    // The head sits in quarantine and the rule is still live through its
    // second shelf: the badge says "held back", not "inactive", and a later
    // shelf out of use is named because the row names only the head.
    putawayRulesFixture.data = [
      {
        id: "r1",
        organization_id: "o1",
        product_template_id: null,
        category_id: "c1",
        context_tag: null,
        location_type_code: null,
        target_location_id: "loc-1",
        priority: 10,
        is_active: true,
        created_at: "2026-09-15T10:00:00Z",
        category_name: "Paints",
        target_location_name: "Quarantine",
        target_location_active: true,
        locations: [
          {
            location_id: "loc-1",
            position: 0,
            location_name: "Quarantine",
            active: false,
            unavailable_reason: "quarantine",
          },
          {
            location_id: "loc-2",
            position: 1,
            location_name: "Shelf B",
            active: true,
            unavailable_reason: null,
          },
          {
            location_id: "loc-3",
            position: 2,
            location_name: "Old Dock",
            active: false,
            unavailable_reason: "archived",
          },
        ],
      },
    ];
    await renderWithHeader(<PutawayRulesPage />);

    expect(await screen.findByText("Quarantine — skipped")).toBeInTheDocument();
    expect(screen.getByText("Old Dock: Archived")).toBeInTheDocument();
    expect(screen.queryByText("Location inactive")).not.toBeInTheDocument();
  });
});
