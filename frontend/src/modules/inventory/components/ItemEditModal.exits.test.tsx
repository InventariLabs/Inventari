import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { render, screen, fireEvent, waitFor, within, act } from "@/test/utils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import ItemEditModal from "./ItemEditModal";
import { Sheet } from "@/components/ui/Sheet";
import { turns } from "@/test/time";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

// jsdom has no canvas, so the real compressor never settles.
vi.mock("@/lib/imageUtils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/imageUtils")>();
  return {
    ...actual,
    compressImage: (file: File) => Promise.resolve(file),
    prepareImageUpload: (file: File) => Promise.resolve(file),
  };
});

const record = {
  id: "1",
  name: "Test Item",
  quantity: 10,
  category_id: "1",
  location_id: "1",
  brand: "Test Brand",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

/**
 * The edit form's other ways out and side doors: Escape closes an untouched
 * form and asks about a touched one, "keep editing" really keeps the edit, a
 * refused save says why and stays open, the delete-reason dialog can be
 * backed out of, a chosen photo waits for Save (and a refused upload
 * says so), and a product that cannot be read settles the valuation section
 * instead of leaving it loading.
 */
describe("ItemEditModal — leaving, refusals and the photo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["items:read", "items:write", "items:delete"]);
  });

  afterEach(() => signOut());

  it("closes an untouched form on Escape", async () => {
    const onClose = vi.fn();
    render(<ItemEditModal itemId="1" onClose={onClose} />);
    await screen.findByDisplayValue("Test Item");

    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalled();
  });

  it("closes itself on Escape, never the card it was opened from", async () => {
    const onClose = vi.fn();
    const onCardClose = vi.fn();
    render(
      <>
        <Sheet open onClose={onCardClose}>
          <p>Product card</p>
        </Sheet>
        <ItemEditModal itemId="1" onClose={onClose} />
      </>,
    );
    const brand = await screen.findByDisplayValue("Test Brand");

    fireEvent.keyDown(brand, { key: "Escape" });

    expect(onCardClose).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("asks before Escape drops an edit made over a card", async () => {
    const onClose = vi.fn();
    const onCardClose = vi.fn();
    render(
      <>
        <Sheet open onClose={onCardClose}>
          <p>Product card</p>
        </Sheet>
        <ItemEditModal itemId="1" onClose={onClose} />
      </>,
    );
    const brand = await screen.findByDisplayValue("Test Brand");
    fireEvent.change(brand, { target: { value: "Typed" } });

    fireEvent.keyDown(brand, { key: "Escape" });

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Leave without saving?");
    expect(onCardClose).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps a touched form open when the reader chooses to keep editing", async () => {
    const onClose = vi.fn();
    render(<ItemEditModal itemId="1" onClose={onClose} />);
    const brand = await screen.findByDisplayValue("Test Brand");
    fireEvent.change(brand, { target: { value: "Typed" } });

    fireEvent.keyDown(window, { key: "Escape" });
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Leave without saving?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Typed")).toBeInTheDocument();
  });

  it("says why a save was refused and stays open", async () => {
    server.use(
      http.put("/api/v1/items/1", () =>
        HttpResponse.json({ detail: "Name already taken" }, { status: 400 }),
      ),
    );
    const onClose = vi.fn();
    render(<ItemEditModal itemId="1" onClose={onClose} />);
    const name = await screen.findByDisplayValue("Test Item");
    fireEvent.change(name, { target: { value: "Renamed" } });

    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Name already taken")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  /** Save sits under the scrolling body and the refusal at the top of it, so
   * a reader who scrolled down to the field they changed has to be taken to
   * the sentence, on every refused press. */
  it("brings the refusal into view, each time the save is refused", async () => {
    const refusal =
      "This record holds 2.500 kg. Changing the unit to l would relabel that number.";
    server.use(
      http.put("/api/v1/items/1", () =>
        HttpResponse.json(
          {
            detail: {
              code: "ITEM_UNIT_CHANGE_BLOCKED_BY_STOCK",
              message: refusal,
            },
          },
          { status: 400 },
        ),
      ),
    );
    render(<ItemEditModal itemId="1" onClose={() => {}} />);
    await screen.findByDisplayValue("Test Item");

    // jsdom lays nothing out: the sheet's body is 400px high from y=100, and
    // the reader has scrolled it until its top is 300px above that.
    const body = document.getElementById("edit-item-form")!.parentElement!;
    body.style.overflowY = "auto";
    let scrolled = 450;
    Object.defineProperty(body, "scrollTop", {
      get: () => scrolled,
      set: (top: number) => {
        scrolled = Math.max(0, top);
      },
    });
    Object.defineProperty(body, "clientHeight", { value: 400 });
    const rects = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const banner = this.getAttribute("role") === "alert";
        return { top: banner ? -200 : 100, height: 40 } as DOMRect;
      });

    const save = screen.getByRole("button", { name: /save changes/i });
    fireEvent.click(save);

    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    await waitFor(() => expect(scrolled).toBe(0));

    scrolled = 450;
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() => expect(scrolled).toBe(0));
    rects.mockRestore();
  });

  it("backs out of the delete-reason dialog without deleting", async () => {
    const deleted = vi.fn();
    server.use(
      http.delete("/api/v1/items/1", () => {
        deleted();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const onClose = vi.fn();
    render(<ItemEditModal itemId="1" onClose={onClose} />);

    fireEvent.click(
      await screen.findByRole("button", { name: /more actions/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /delete product/i }),
    );
    await screen.findByTestId("deletion-reason");
    const dialog = screen
      .getByTestId("deletion-reason")
      .closest("[role='alertdialog'], [role='dialog']") as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByTestId("deletion-reason")).toBeNull(),
    );
    expect(deleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  const pickPhoto = (container: HTMLElement) => {
    const input = container.querySelector(
      'input[type="file"][accept="image/*"]',
    ) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "p.jpg", { type: "image/jpeg" })] },
    });
  };

  describe("a picked photo", () => {
    beforeEach(() => {
      // jsdom has no object URLs.
      URL.createObjectURL = vi.fn(() => "blob:picked");
      URL.revokeObjectURL = vi.fn();
    });

    it("is not written back by the update: the update never carries the picture the sheet opened with", async () => {
      let sent: Record<string, unknown> = {};
      server.use(
        http.get("/api/v1/items/1", () =>
          HttpResponse.json({ ...record, image_url: "/uploads/old.jpg" }),
        ),
        http.put("/api/v1/items/1", async ({ request }) => {
          sent = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(record);
        }),
      );
      const onClose = vi.fn();
      render(<ItemEditModal itemId="1" onClose={onClose} />);
      const name = await screen.findByDisplayValue("Test Item");
      fireEvent.change(name, { target: { value: "Renamed" } });

      fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(sent.name).toBe("Renamed");
      expect(sent).not.toHaveProperty("image_url");
    });

    it("keeps Save busy until the photo is stored, so a second click sends nothing", async () => {
      let release: () => void = () => {};
      const puts = vi.fn();
      const posts = vi.fn();
      server.use(
        http.put("/api/v1/items/1", () => {
          puts();
          return HttpResponse.json(record);
        }),
        http.post("/api/v1/items/1/image", async () => {
          posts();
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return HttpResponse.json({ image_url: "/uploads/stored.jpg" });
        }),
      );
      const onClose = vi.fn();
      const { container } = render(
        <ItemEditModal itemId="1" onClose={onClose} />,
      );
      await screen.findByDisplayValue("Test Item");
      pickPhoto(container);
      const save = screen.getByRole("button", { name: /save changes/i });

      fireEvent.click(save);
      await waitFor(() => expect(puts).toHaveBeenCalledTimes(1));
      // The update is answered; the photo is still on its way.
      await waitFor(() => expect(posts).toHaveBeenCalledTimes(1));
      await turns();
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(puts).toHaveBeenCalledTimes(1);

      release();
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it("waits for Save: nothing is uploaded and the sheet asks before it is closed", async () => {
      const uploads = vi.fn();
      server.use(
        http.post("/api/v1/items/1/image", () => {
          uploads();
          return HttpResponse.json({ image_url: "/uploads/stored.jpg" });
        }),
      );
      const onClose = vi.fn();
      const { container } = render(
        <ItemEditModal itemId="1" onClose={onClose} />,
      );
      await screen.findByDisplayValue("Test Item");

      pickPhoto(container);

      await waitFor(() =>
        expect(screen.getByRole("img", { name: /preview/i })).toHaveAttribute(
          "src",
          "blob:picked",
        ),
      );
      expect(uploads).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(await screen.findByRole("alertdialog")).toHaveTextContent(
        "Leave without saving?",
      );
      expect(onClose).not.toHaveBeenCalled();
    });

    it("is uploaded after the item is saved, so the save cannot write the old picture over it", async () => {
      const calls: string[] = [];
      server.use(
        http.put("/api/v1/items/1", () => {
          calls.push("save");
          return HttpResponse.json(record);
        }),
        http.post("/api/v1/items/1/image", () => {
          calls.push("photo");
          return HttpResponse.json({ image_url: "/uploads/stored.jpg" });
        }),
      );
      const onClose = vi.fn();
      const { container } = render(
        <ItemEditModal itemId="1" onClose={onClose} />,
      );
      await screen.findByDisplayValue("Test Item");
      pickPhoto(container);

      fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(calls).toEqual(["save", "photo"]);
    });

    it("says so when the photo is refused on Save, and the sheet stays open", async () => {
      server.use(
        http.post("/api/v1/items/1/image", () =>
          HttpResponse.json({ detail: "Not an image" }, { status: 400 }),
        ),
      );
      const onClose = vi.fn();
      const { container } = render(
        <ItemEditModal itemId="1" onClose={onClose} />,
      );
      await screen.findByDisplayValue("Test Item");
      pickPhoto(container);

      fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

      expect(await screen.findByText("Not an image")).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("keeps showing the picked photo when the local preview finishes reading later", async () => {
      const readers: Array<() => void> = [];
      class SlowReader {
        result: string | null = null;
        onloadend: (() => void) | null = null;
        readAsDataURL() {
          readers.push(() => {
            this.result = "data:image/jpeg;base64,eA==";
            this.onloadend?.();
          });
        }
      }
      vi.stubGlobal("FileReader", SlowReader);
      try {
        const { container } = render(
          <ItemEditModal itemId="1" onClose={vi.fn()} />,
        );
        await screen.findByDisplayValue("Test Item");
        pickPhoto(container);
        await waitFor(() =>
          expect(screen.getByRole("img", { name: /preview/i })).toHaveAttribute(
            "src",
            "blob:picked",
          ),
        );

        readers.forEach((finish) => act(finish));

        expect(screen.getByRole("img", { name: /preview/i })).toHaveAttribute(
          "src",
          "blob:picked",
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it("stops loading the valuation when the product behind the record cannot be read", async () => {
    server.use(
      http.get("/api/v1/items/1", () =>
        HttpResponse.json({ ...record, template_id: "tpl-gone" }),
      ),
      http.get("/api/v1/items/product-templates/tpl-gone", () =>
        HttpResponse.json({ detail: "gone" }, { status: 404 }),
      ),
    );
    render(<ItemEditModal itemId="1" onClose={vi.fn()} />);

    expect(await screen.findByDisplayValue("Test Item")).toBeInTheDocument();
    // The section settles on "no cost layers" instead of spinning forever.
    expect(await screen.findByText(/No cost layers yet/)).toBeInTheDocument();
    expect(screen.queryByText("Loading valuation…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save changes/i }),
    ).toBeInTheDocument();
  });

  describe("nutrition typed by hand in the sheet", () => {
    const withTemplate = () =>
      server.use(
        http.get("/api/v1/modules/my", () =>
          HttpResponse.json(["core", "items", "nutrition"]),
        ),
        http.get("/api/v1/items/1", () =>
          HttpResponse.json({ ...record, template_id: "tpl-1", metadata: {} }),
        ),
        http.get("/api/v1/items/product-templates/tpl-1", () =>
          HttpResponse.json({ id: "tpl-1", name: "Test Item", meta_data: {} }),
        ),
      );

    const typeEnergy = async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: /enter values by hand/i }),
      );
      fireEvent.change(await screen.findByLabelText(/^energy \(kcal\)/i), {
        target: { value: "64" },
      });
    };

    it("is saved by Save changes, before the product's own save", async () => {
      withTemplate();
      const calls: string[] = [];
      let sent: unknown;
      server.use(
        http.patch(
          "/api/v1/items/product-templates/tpl-1/nutrition",
          async ({ request }) => {
            calls.push("nutrition");
            sent = await request.json();
            return HttpResponse.json({});
          },
        ),
        http.put("/api/v1/items/1", async ({ request }) => {
          calls.push("item");
          return HttpResponse.json(await request.json());
        }),
      );
      const onClose = vi.fn();
      render(<ItemEditModal itemId="1" onClose={onClose} />);
      await screen.findByDisplayValue("Test Item");
      await typeEnergy();

      fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(calls).toEqual(["nutrition", "item"]);
      expect(sent).toEqual({ nutrition_info: { calories_kcal: 64 } });
    });

    it("stops the save, naming the refusal, when the figures are refused", async () => {
      withTemplate();
      let itemSaved = false;
      server.use(
        http.patch("/api/v1/items/product-templates/tpl-1/nutrition", () =>
          HttpResponse.json({ detail: "Energy is too high" }, { status: 422 }),
        ),
        http.put("/api/v1/items/1", () => {
          itemSaved = true;
          return HttpResponse.json(record);
        }),
      );
      const onClose = vi.fn();
      render(<ItemEditModal itemId="1" onClose={onClose} />);
      await screen.findByDisplayValue("Test Item");
      await typeEnergy();

      fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

      expect(await screen.findByText("Energy is too high")).toBeInTheDocument();
      expect(itemSaved).toBe(false);
      expect(onClose).not.toHaveBeenCalled();
    });

    it("asks before the sheet closes over unsaved figures", async () => {
      withTemplate();
      const onClose = vi.fn();
      render(<ItemEditModal itemId="1" onClose={onClose} />);
      await screen.findByDisplayValue("Test Item");
      await typeEnergy();

      fireEvent.keyDown(window, { key: "Escape" });

      expect(await screen.findByRole("alertdialog")).toHaveTextContent(
        "Leave without saving?",
      );
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
