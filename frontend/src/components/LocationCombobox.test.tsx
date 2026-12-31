import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { makeStorageSummary } from "@/test/factories/storage";
import { signInWith, signOut } from "@/test/auth";
import { QueryWrapper } from "@/test/queryWrapper";
import { serveLocations } from "@/test/serveLocations";
import { LocationCombobox } from "./LocationCombobox";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const SHELVES = Array.from({ length: 300 }, (_, i) => ({
  id: `shelf-${i}`,
  name: `Shelf ${i}`,
  parent_id: "wh",
}));
const FLOOR = [{ id: "wh", name: "Warehouse", parent_id: null }, ...SHELVES];

function renderPicker(value = "") {
  const onChange = vi.fn();
  render(
    <QueryWrapper>
      <LocationCombobox
        label="To"
        value={value}
        onChange={onChange}
        scope={{ purpose: "stock" }}
      />
    </QueryWrapper>,
  );
  return onChange;
}

describe("LocationCombobox", () => {
  it("offers one page and finds the last of 300 shelves by asking the server", async () => {
    const requests = serveLocations(FLOOR);
    const onChange = renderPicker();

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    await screen.findByText("Shelf 0");
    expect(screen.queryByText("Shelf 299")).not.toBeInTheDocument();
    expect(requests.every((r) => r.get("limit") === "30")).toBe(true);

    fireEvent.change(screen.getByRole("combobox", { name: /^search/i }), {
      target: { value: "Shelf 299" },
    });
    const row = await screen.findByText("Shelf 299");
    expect(requests.at(-1)?.get("q")).toBe("Shelf 299");

    fireEvent.click(row);
    expect(onChange).toHaveBeenCalledWith("shelf-299");
  });

  it("names a place that is not on the first page", async () => {
    serveLocations(FLOOR);
    renderPicker("shelf-250");

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "To" })).toHaveTextContent(
        "Shelf 250",
      ),
    );
  });

  it("puts the way to a place under its name", async () => {
    serveLocations(FLOOR);
    renderPicker();

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    const row = await screen.findByText("Shelf 0");
    expect(row.closest("button")).toHaveTextContent("Warehouse");
  });
});

describe("LocationCombobox — a search that matches only a module's places", () => {
  const TREE = [
    { id: "wh", name: "Warehouse" },
    { id: "srv", name: "Server Room", context_tag: "equipment" },
  ];

  const search = (text: string) => {
    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    fireEvent.change(screen.getByRole("combobox", { name: /^search/i }), {
      target: { value: text },
    });
  };

  it("names the place and the module that keeps it, instead of no results", async () => {
    serveLocations(TREE);
    renderPicker();

    search("server");

    expect(
      await screen.findByText(
        "Not available in this field (Equipment Tracking locations): Server Room",
      ),
    ).toBeInTheDocument();
  });

  it("names the module places a mixed answer leaves out", async () => {
    const mixed = [
      { id: "wh", name: "Warehouse" },
      { id: "storage", name: "Storage Room" },
      { id: "it", name: "IT Storage", context_tag: "equipment" },
    ];
    serveLocations(mixed);
    renderPicker();

    search("storage");

    expect(await screen.findByText("Storage Room")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Not available in this field (Equipment Tracking locations): IT Storage",
      ),
    ).toBeInTheDocument();
  });

  it("says nothing of the kind when no place matches at all", async () => {
    const requests = serveLocations(TREE);
    renderPicker();

    search("nowhere");

    await waitFor(() =>
      expect(
        requests.some(
          (r) => r.get("q") === "nowhere" && !r.get("exclude_module_contexts"),
        ),
      ).toBe(true),
    );
    expect(
      screen.queryByText(/not available in this field/i),
    ).not.toBeInTheDocument();
  });
});

describe("LocationCombobox — creating a new place", () => {
  beforeEach(() => {
    signInWith(["locations:read", "locations:write"]);
  });

  afterEach(() => {
    signOut();
  });

  function StatefulPicker({ onChange }: { onChange: (id: string) => void }) {
    const [value, setValue] = useState("");
    return (
      <LocationCombobox
        label="To"
        creatable
        value={value}
        onChange={(id) => {
          setValue(id);
          onChange(id);
        }}
        scope={{ purpose: "stock" }}
      />
    );
  }

  it("offers to create before anything is typed, beside the places already listed", async () => {
    serveLocations([{ id: "wh", name: "Warehouse" }]);
    render(
      <QueryWrapper>
        <LocationCombobox
          label="To"
          creatable
          value=""
          onChange={vi.fn()}
          scope={{ purpose: "stock" }}
        />
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    await screen.findByText("Warehouse");
    expect(
      screen.getByRole("option", { name: /add new location/i }),
    ).toBeInTheDocument();
  });

  it("offers no create door on a picker that is not a destination", async () => {
    serveLocations([{ id: "wh", name: "Warehouse" }]);
    render(
      <QueryWrapper>
        <LocationCombobox
          label="To"
          value=""
          onChange={vi.fn()}
          scope={{ purpose: "stock" }}
        />
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    await screen.findByText("Warehouse");
    fireEvent.change(screen.getByRole("combobox", { name: /^search/i }), {
      target: { value: "New shelf" },
    });
    expect(await screen.findByText("No results")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /add new location/i }),
    ).not.toBeInTheDocument();
  });

  it("offers no create door to a reader who may not write locations", async () => {
    signInWith(["locations:read"]);
    serveLocations([{ id: "wh", name: "Warehouse" }]);
    render(
      <QueryWrapper>
        <LocationCombobox
          label="To"
          creatable
          value=""
          onChange={vi.fn()}
          scope={{ purpose: "stock" }}
        />
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    await screen.findByText("Warehouse");
    expect(
      screen.queryByRole("option", { name: /add new location/i }),
    ).not.toBeInTheDocument();
  });

  it("creates the typed place under a parent and selects it", async () => {
    const rows = [
      makeStorageSummary({
        id: "wh",
        name: "Warehouse",
        full_path: "Warehouse",
      }),
    ];
    const posted: Array<Record<string, unknown>> = [];
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({ id: "org-1", name: "Org", settings: {} }),
      ),
      http.get("/api/v1/locations", ({ request }) => {
        const params = new URL(request.url).searchParams;
        const needle = (params.get("q") ?? "").toLowerCase();
        const hits = rows.filter(
          (row) =>
            !needle ||
            row.name.toLowerCase().includes(needle) ||
            (row.full_path ?? "").toLowerCase().includes(needle),
        );
        const limit = Number(params.get("limit") ?? 50);
        return HttpResponse.json({
          items: hits.slice(0, limit),
          total: hits.length,
          limit,
          offset: 0,
          has_more: false,
        });
      }),
      http.post("/api/v1/locations", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        posted.push(body);
        const parent = rows.find((row) => row.id === body.parent_id);
        const created = makeStorageSummary({
          id: "loc-new",
          name: String(body.name),
          parent_id: (body.parent_id as string) ?? null,
          full_path: parent
            ? `${parent.full_path} › ${body.name}`
            : String(body.name),
        });
        rows.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    const onChange = vi.fn();
    render(
      <QueryWrapper>
        <StatefulPicker onChange={onChange} />
      </QueryWrapper>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    fireEvent.change(screen.getByRole("combobox", { name: /^search/i }), {
      target: { value: "Shelf B" },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: /add new location/i }),
    );

    expect(await screen.findByLabelText(/^name$/i)).toHaveValue("Shelf B");
    fireEvent.click(await screen.findByRole("combobox", { name: /inside/i }));
    fireEvent.click(await screen.findByRole("option", { name: /warehouse/i }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("loc-new"));
    expect(posted).toEqual([{ name: "Shelf B", parent_id: "wh" }]);
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "To" })).toHaveTextContent(
        "Shelf B",
      ),
    );
  });
});
