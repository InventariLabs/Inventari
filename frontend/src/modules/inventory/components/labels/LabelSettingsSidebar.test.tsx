/**
 * The size fields on the print window looked switched off: a filled inset
 * background, no border of its own — the shape this app uses for a disabled
 * control — even though every one of them accepts typing.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Input } from "@/components/ui/Input";
import { useSettingsStore } from "@/store/settingsStore";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import enLabels from "@/i18n/locales/en/labels.json";
import type { LabelPool } from "@/types";
import { LabelSettingsSidebar } from "./LabelSettingsSidebar";

// No printer registered: the sidebar as it is for a downloaded file. With a
// printer it is LabelPreviewPrinter.test.tsx's.
vi.mock("@/modules/shared/hooks/usePrintQueue", () => ({
  usePrintAgents: () => ({ data: [] }),
}));

// The unit catalogue's own step says whether a unit counts whole things. What
// is under test here is the sidebar, so the lookup is answered from the
// symbol: pcs counts whole, a measured unit does not.
vi.mock("@/hooks/useUomPrecision", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUomPrecisionBySymbol: (symbol: string | null | undefined) => {
    const isInteger = symbol === "pcs" || symbol === "pack";
    return {
      stepString: isInteger ? "1" : "0.001",
      step: isInteger ? 1 : 0.001,
      min: isInteger ? 1 : 0.001,
      isInteger,
      decimalPlaces: isInteger ? 0 : 3,
    };
  },
}));

const settings = {
  width: 50,
  height: 24,
  publicUrl: "https://example.test",
  customDescription: "",
  qrOnly: false,
  copiesPerLabel: 1,
  showCode: false,
};

// A real translator, not `(key) => key`: under the identity stub every
// assertion on a label asserts the key, and passes whether the translation
// exists or not.
const t = tFor("labels") as never;

const renderSidebar = () =>
  render(
    <LabelSettingsSidebar
      selectedLabels={[] as LabelPool[]}
      printSettings={settings}
      setPrintSettings={vi.fn()}
      t={t}
    />,
  );

/** Classes a plain field in this app carries — the storage edit sheet's. */
const referenceClasses = () => {
  const { container, unmount } = render(<Input label="reference" />);
  const classes = (container.querySelector("input") as HTMLInputElement)
    .className;
  unmount();
  return classes.split(" ").filter(Boolean);
};

describe("LabelSettingsSidebar", () => {
  it("styles the size fields like every other field in the app", () => {
    const reference = referenceClasses();
    renderSidebar();

    const width = screen.getByLabelText(`${enLabels.previewModal.width} (mm)`);
    for (const cls of reference) {
      expect(width.className.split(" ")).toContain(cls);
    }
    expect(width.className).not.toContain("bg-surface-inset");
  });

  it("keeps the millimetre unit lower case under the all-caps headings", () => {
    renderSidebar();

    const units = screen.getAllByText("(mm)");
    expect(units.length).toBeGreaterThan(0);
    for (const unit of units) {
      expect(unit).toHaveClass("normal-case");
    }
  });

  it("names each field for a reader, not just for the eye", () => {
    renderSidebar();

    // Each input is named by its label, so a reader hears what the field is.
    expect(
      screen.getByLabelText(enLabels.previewModal.labelDescription),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(`${enLabels.previewModal.height} (mm)`),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(enLabels.previewModal.copies),
    ).toBeInTheDocument();
  });
});

/**
 * What goes on the label is one choice of four arrangements, so the word "code"
 * means one thing: the QR square, or the string STM-K9XP beside it. Each
 * arrangement is named as a whole, including a short code with no caption.
 */
describe("what goes on the label", () => {
  const renderWith = (
    printSettings: typeof settings,
    setPrintSettings = vi.fn(),
  ) => {
    const view = render(
      <LabelSettingsSidebar
        selectedLabels={[] as LabelPool[]}
        printSettings={printSettings}
        setPrintSettings={setPrintSettings}
        t={t}
      />,
    );
    return { ...view, setPrintSettings };
  };

  // Exact names, not a regex: "description" is a prefix of
  // "descriptionAndCode" and matched both.
  const option = (name: string) => screen.getByRole("radio", { name });

  it("offers every arrangement, whichever one is current", () => {
    renderWith({ ...settings, qrOnly: true, showCode: true });

    // Nothing is conditional: every arrangement stays on screen, so no control moves.
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(option(enLabels.previewModal.content.codeOnly)).toBeChecked();
  });

  it.each([
    [
      enLabels.previewModal.content.description,
      { qrOnly: false, showCode: false },
    ],
    [
      enLabels.previewModal.content.descriptionAndCode,
      { qrOnly: false, showCode: true },
    ],
    [enLabels.previewModal.content.codeOnly, { qrOnly: true, showCode: true }],
    [enLabels.previewModal.content.qrOnly, { qrOnly: true, showCode: false }],
  ])("sends %s as the pair the renderer understands", (key, expected) => {
    const { setPrintSettings } = renderWith({
      ...settings,
      qrOnly: false,
      showCode: false,
    });

    option(key).click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining(expected),
    );
  });
});

/**
 * A preset is a guess about the stock in the printer. Every one of them was
 * wider than it was tall, so a label carrying nothing but a QR had no size
 * that fitted it: 30 mm of a 50 x 24 die-cut label left blank, and on a
 * sheet there is nothing to trim.
 */
describe("the sizes on offer follow what the label carries", () => {
  const renderWith = (printSettings: typeof settings) => {
    const setPrintSettings = vi.fn();
    render(
      <LabelSettingsSidebar
        selectedLabels={[] as LabelPool[]}
        printSettings={printSettings}
        setPrintSettings={setPrintSettings}
        t={t}
      />,
    );
    return setPrintSettings;
  };

  it("offers square sizes once nothing but the square is printed", () => {
    renderWith({ ...settings, qrOnly: true, showCode: false });

    expect(
      screen.getByRole("button", {
        name: `${enLabels.previewModal.preset.square} 24×24`,
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: `${enLabels.previewModal.preset.standard} 50×24`,
      }),
    ).toBeNull();
  });

  it("carries the size along when the current one was a preset", () => {
    const setPrintSettings = renderWith(settings);

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.qrOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ qrOnly: true, width: 24, height: 24 }),
    );
  });

  it("leaves a size somebody typed exactly where it is", () => {
    // Not a guess about the stock — somebody measured their labels.
    const setPrintSettings = renderWith({ ...settings, width: 47, height: 19 });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.qrOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ qrOnly: true, width: 47, height: 19 }),
    );
  });

  it.each([
    [
      enLabels.previewModal.content.description,
      { qrOnly: false, showCode: false },
    ],
    [
      enLabels.previewModal.content.descriptionAndCode,
      { qrOnly: false, showCode: true },
    ],
  ])("offers the 50×18 tape preset with %s", (_, state) => {
    renderWith({ ...settings, ...state });

    expect(
      screen.getByRole("button", {
        name: `${enLabels.previewModal.preset.tape} 50×18`,
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: `${enLabels.previewModal.preset.tapeWithoutDescription} 20×18`,
      }),
    ).toBeNull();
  });

  it.each([
    [enLabels.previewModal.content.codeOnly, { qrOnly: true, showCode: true }],
    [enLabels.previewModal.content.qrOnly, { qrOnly: true, showCode: false }],
  ])(
    "offers the 20×18 tape preset without a description with %s",
    (_, state) => {
      renderWith({ ...settings, ...state });

      expect(
        screen.getByRole("button", {
          name: `${enLabels.previewModal.preset.tapeWithoutDescription} 20×18`,
        }),
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", {
          name: `${enLabels.previewModal.preset.tape} 50×18`,
        }),
      ).toBeNull();
    },
  );

  it("moves 50×18 to 20×18 when the description is switched off", () => {
    const setPrintSettings = renderWith({
      ...settings,
      width: 50,
      height: 18,
      qrOnly: false,
      showCode: false,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.qrOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ qrOnly: true, width: 20, height: 18 }),
    );
  });

  it("moves 20×18 to 50×18 when a description is switched on", () => {
    const setPrintSettings = renderWith({
      ...settings,
      width: 20,
      height: 18,
      qrOnly: true,
      showCode: true,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.description })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: false,
        width: 50,
        height: 18,
      }),
    );
  });

  afterEach(() => {
    act(() => {
      useSettingsStore.setState({
        labelSizeWithDescription: null,
        labelSizeWithoutDescription: null,
      });
    });
  });

  it("switches to the size remembered for a code-alone label", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 62, height: 29 },
      labelSizeWithoutDescription: { width: 40, height: 40 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 62,
      height: 29,
      qrOnly: false,
      showCode: false,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.codeOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ qrOnly: true, width: 40, height: 40 }),
    );
  });

  it("opens a label with a description at its own remembered size, not the code-alone one", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 62, height: 29 },
      labelSizeWithoutDescription: { width: 40, height: 40 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 40,
      height: 40,
      qrOnly: true,
      showCode: true,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.description })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: false,
        width: 62,
        height: 29,
      }),
    );
  });

  it("keeps a picked size when the code is added without a description change", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 50, height: 18 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 62,
      height: 29,
      qrOnly: false,
      showCode: false,
    });

    screen
      .getByRole("radio", {
        name: enLabels.previewModal.content.descriptionAndCode,
      })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: true,
        width: 62,
        height: 29,
      }),
    );
  });

  it("keeps a typed size when the code is added without a description change", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 50, height: 18 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 70,
      height: 30,
      qrOnly: false,
      showCode: false,
    });

    screen
      .getByRole("radio", {
        name: enLabels.previewModal.content.descriptionAndCode,
      })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: true,
        width: 70,
        height: 30,
      }),
    );
  });

  it("keeps the size when only the code changes on a label without a description", () => {
    useSettingsStore.setState({
      labelSizeWithoutDescription: { width: 40, height: 40 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 24,
      height: 24,
      qrOnly: true,
      showCode: false,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.codeOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: true,
        showCode: true,
        width: 24,
        height: 24,
      }),
    );
  });

  it("applies the remembered size when the current one is remembered for the old content", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 70, height: 30 },
      labelSizeWithoutDescription: { width: 20, height: 18 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 70,
      height: 30,
      qrOnly: false,
      showCode: false,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.codeOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: true,
        showCode: true,
        width: 20,
        height: 18,
      }),
    );
  });

  it("applies the remembered size when a description is switched on from a custom remembered size", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 60, height: 40 },
      labelSizeWithoutDescription: { width: 70, height: 30 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 70,
      height: 30,
      qrOnly: true,
      showCode: true,
    });

    screen
      .getByRole("radio", {
        name: enLabels.previewModal.content.description,
      })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: false,
        width: 60,
        height: 40,
      }),
    );
  });

  it("keeps a typed size when the description is switched off", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 50, height: 18 },
      labelSizeWithoutDescription: { width: 20, height: 18 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 70,
      height: 30,
      qrOnly: false,
      showCode: true,
    });

    screen
      .getByRole("radio", { name: enLabels.previewModal.content.codeOnly })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: true,
        showCode: true,
        width: 70,
        height: 30,
      }),
    );
  });

  it("keeps a typed size when the description is switched on", () => {
    useSettingsStore.setState({
      labelSizeWithDescription: { width: 50, height: 18 },
      labelSizeWithoutDescription: { width: 20, height: 18 },
    });
    const setPrintSettings = renderWith({
      ...settings,
      width: 70,
      height: 30,
      qrOnly: true,
      showCode: true,
    });

    screen
      .getByRole("radio", {
        name: enLabels.previewModal.content.descriptionAndCode,
      })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        qrOnly: false,
        showCode: true,
        width: 70,
        height: 30,
      }),
    );
  });
});

describe("a label too narrow for a description", () => {
  const renderFor = (overrides: Partial<typeof settings> = {}) => {
    render(
      <LabelSettingsSidebar
        selectedLabels={[] as LabelPool[]}
        printSettings={{ ...settings, ...overrides }}
        setPrintSettings={vi.fn()}
        t={t}
      />,
    );
  };
  const note = (enLabels.previewModal.descriptionTooNarrow as string).replace(
    "{{min}}",
    "24",
  );

  it.each([
    [
      enLabels.previewModal.content.description,
      { qrOnly: false, showCode: false },
    ],
    [
      enLabels.previewModal.content.descriptionAndCode,
      { qrOnly: false, showCode: true },
    ],
  ])("says a %s label at 20×18 cannot hold a description", (_, state) => {
    renderFor({ width: 20, height: 18, ...state });

    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("says nothing once the label has room for the description", () => {
    renderFor({ width: 50, height: 18 });

    expect(screen.queryByText(note)).toBeNull();
  });

  it("treats 24 mm as the first width with room for a description", () => {
    renderFor({ width: 24, height: 24 });

    expect(screen.queryByText(note)).toBeNull();
  });

  it("keeps the note off when the label carries no description", () => {
    renderFor({ width: 20, height: 18, qrOnly: true, showCode: false });

    expect(screen.queryByText(note)).toBeNull();
  });
});

/**
 * The page keeps the settings in one object and the sidebar writes the whole
 * of it back on every edit, so an edit that dropped a sibling field would
 * quietly reset it.
 */
describe("what the sidebar writes back", () => {
  const renderWith = (
    overrides: Partial<typeof settings> = {},
    selectedLabels: LabelPool[] = [],
  ) => {
    const setPrintSettings = vi.fn();
    render(
      <LabelSettingsSidebar
        selectedLabels={selectedLabels}
        printSettings={{ ...settings, ...overrides }}
        setPrintSettings={setPrintSettings}
        t={t}
      />,
    );
    return setPrintSettings;
  };

  it("takes a preset's two numbers and leaves the rest alone", () => {
    const setPrintSettings = renderWith({ customDescription: "Jam" });

    screen
      .getByRole("button", {
        name: `${enLabels.previewModal.preset.narrow} 50×12`,
      })
      .click();

    expect(setPrintSettings).toHaveBeenCalledWith({
      ...settings,
      customDescription: "Jam",
      width: 50,
      height: 12,
    });
  });

  it("writes the description as typed", () => {
    const setPrintSettings = renderWith();

    fireEvent.change(
      screen.getByLabelText(enLabels.previewModal.labelDescription),
      { target: { value: "Grandma's jam" } },
    );

    expect(setPrintSettings).toHaveBeenCalledWith({
      ...settings,
      customDescription: "Grandma's jam",
    });
  });

  it("writes the width and the height as numbers, and zero for a cleared field", () => {
    const setPrintSettings = renderWith();

    fireEvent.change(
      screen.getByLabelText(`${enLabels.previewModal.width} (mm)`),
      {
        target: { value: "45.5" },
      },
    );
    expect(setPrintSettings).toHaveBeenLastCalledWith({
      ...settings,
      width: 45.5,
    });

    fireEvent.change(
      screen.getByLabelText(`${enLabels.previewModal.height} (mm)`),
      { target: { value: "19" } },
    );
    expect(setPrintSettings).toHaveBeenLastCalledWith({
      ...settings,
      height: 19,
    });

    fireEvent.change(
      screen.getByLabelText(`${enLabels.previewModal.height} (mm)`),
      { target: { value: "" } },
    );
    expect(setPrintSettings).toHaveBeenLastCalledWith({
      ...settings,
      height: 0,
    });
  });

  describe("copies per label", () => {
    it("steps up by one", () => {
      const up = renderWith({ copiesPerLabel: 3 });
      screen.getByRole("button", { name: "Increase" }).click();
      expect(up).toHaveBeenCalledWith({ ...settings, copiesPerLabel: 4 });
    });

    it("stops at one when the minus is pressed on a single copy", () => {
      const setPrintSettings = renderWith({ copiesPerLabel: 1 });

      screen.getByRole("button", { name: "Decrease" }).click();

      expect(setPrintSettings).toHaveBeenCalledWith({
        ...settings,
        copiesPerLabel: 1,
      });
    });

    it("steps down from three to two", () => {
      const setPrintSettings = renderWith({ copiesPerLabel: 3 });

      screen.getByRole("button", { name: "Decrease" }).click();

      expect(setPrintSettings).toHaveBeenCalledWith({
        ...settings,
        copiesPerLabel: 2,
      });
    });

    it("stops at 200 when the plus is pressed on the most the printer is asked for", () => {
      const setPrintSettings = renderWith({ copiesPerLabel: 200 });

      screen.getByRole("button", { name: "Increase" }).click();

      expect(setPrintSettings).toHaveBeenCalledWith({
        ...settings,
        copiesPerLabel: 200,
      });
    });

    it("offers the stock quantity of a single assigned product as the copy count", () => {
      // One sticker per unit on the shelf is what a goods-in bench prints.
      const setPrintSettings = renderWith({}, [
        {
          id: "1",
          short_code: "STM-0001",
          assigned_item_quantity: 12,
          assigned_item_unit: "pcs",
        } as LabelPool,
      ]);

      fireEvent.click(
        screen.getByRole("button", { name: /Set to product qty/ }),
      );

      expect(setPrintSettings).toHaveBeenCalledWith({
        ...settings,
        copiesPerLabel: 12,
      });
    });

    it("holds a typed count between one and 200", () => {
      const setPrintSettings = renderWith({ copiesPerLabel: 5 });
      const field = screen.getByLabelText("Copies per label");

      fireEvent.change(field, { target: { value: "0" } });
      expect(setPrintSettings).toHaveBeenLastCalledWith({
        ...settings,
        copiesPerLabel: 1,
      });
      fireEvent.change(field, { target: { value: "5000" } });
      expect(setPrintSettings).toHaveBeenLastCalledWith({
        ...settings,
        copiesPerLabel: 200,
      });
    });
  });
});

describe("copies to match the product's quantity", () => {
  const renderFor = (
    quantity: number,
    setPrintSettings = vi.fn(),
    unit = "pcs",
  ) =>
    render(
      <LabelSettingsSidebar
        selectedLabels={[
          {
            id: "l-1",
            short_code: "STM-0001",
            assigned_item_quantity: quantity,
            assigned_item_unit: unit,
          } as LabelPool,
        ]}
        printSettings={settings}
        setPrintSettings={setPrintSettings}
        t={t}
      />,
    );

  it("writes the unit in the reader's words, not its code", async () => {
    await withLanguage("pl", () => {
      renderFor(3);

      expect(
        screen.getByRole("button", { name: /: 3 szt\./ }),
      ).toBeInTheDocument();
    });
  });

  it("sets a count that fits the field", () => {
    const setPrintSettings = vi.fn();
    renderFor(12, setPrintSettings);

    fireEvent.click(
      screen.getByRole("button", { name: /set to product qty/i }),
    );

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ copiesPerLabel: 12 }),
    );
  });

  it("asks for no more copies than the field takes", () => {
    const setPrintSettings = vi.fn();
    renderFor(540, setPrintSettings);

    fireEvent.click(
      screen.getByRole("button", { name: /set to product qty/i }),
    );

    expect(setPrintSettings).toHaveBeenCalledWith(
      expect.objectContaining({ copiesPerLabel: 200 }),
    );
  });

  it("says the field takes the maximum when the count is above it", () => {
    renderFor(540);

    expect(
      screen.getByText(/at most 200 copies fit in the field/i),
    ).toBeInTheDocument();
  });

  it("is not offered for a weight in kilograms", () => {
    renderFor(1.2, vi.fn(), "kg");

    expect(
      screen.queryByRole("button", { name: /set to product qty/i }),
    ).toBeNull();
  });

  it("is not offered for a weight in grams typed as a whole number", () => {
    renderFor(750, vi.fn(), "g");

    expect(
      screen.queryByRole("button", { name: /set to product qty/i }),
    ).toBeNull();
  });
});
