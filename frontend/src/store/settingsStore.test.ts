import { describe, it, expect, beforeEach } from "vitest";
import {
  labelSizeFor,
  useSettingsStore,
  type LabelSize,
} from "./settingsStore";

describe("useSettingsStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({
      publicUrl: window.location.origin,
      defaultLabelWidth: 50,
      defaultLabelHeight: 24,
      labelSizeWithDescription: null,
      labelSizeWithoutDescription: null,
      defaultLabelPrefix: "STM",
      defaultStoragePrefix: "LOC",
    });
  });

  it("has correct initial values", () => {
    const state = useSettingsStore.getState();
    expect(state.defaultLabelWidth).toBe(50);
    expect(state.defaultLabelHeight).toBe(24);
    expect(state.defaultLabelPrefix).toBe("STM");
    expect(state.defaultStoragePrefix).toBe("LOC");
  });

  it("setPublicUrl updates publicUrl", () => {
    useSettingsStore.getState().setPublicUrl("https://my.app");
    expect(useSettingsStore.getState().publicUrl).toBe("https://my.app");
  });

  it("setLabelDefaults updates width and height", () => {
    useSettingsStore.getState().setLabelDefaults(62, 29);
    const state = useSettingsStore.getState();
    expect(state.defaultLabelWidth).toBe(62);
    expect(state.defaultLabelHeight).toBe(29);
  });

  it("remembers label sizes separately for labels with a description and without", () => {
    useSettingsStore.getState().rememberLabelSize(true, 50, 18);
    useSettingsStore.getState().rememberLabelSize(false, 20, 18);
    const state = useSettingsStore.getState();
    expect(state.labelSizeWithDescription).toEqual({ width: 50, height: 18 });
    expect(state.labelSizeWithoutDescription).toEqual({
      width: 20,
      height: 18,
    });
  });

  it("opens at the default size when nothing has been remembered yet", () => {
    const state = useSettingsStore.getState();
    expect(labelSizeFor(state, true)).toEqual({ width: 50, height: 24 });
    expect(labelSizeFor(state, false)).toEqual({ width: 50, height: 24 });
  });

  it("persists remembered sizes in this browser", () => {
    useSettingsStore.getState().rememberLabelSize(false, 20, 18);
    const stored = JSON.parse(
      localStorage.getItem("inventari-settings") ?? "{}",
    ) as { state?: { labelSizeWithoutDescription?: LabelSize } };
    expect(stored.state?.labelSizeWithoutDescription).toEqual({
      width: 20,
      height: 18,
    });
  });

  it("setPrefixes updates label and storage prefixes", () => {
    useSettingsStore.getState().setPrefixes("INV", "STO");
    const state = useSettingsStore.getState();
    expect(state.defaultLabelPrefix).toBe("INV");
    expect(state.defaultStoragePrefix).toBe("STO");
  });
});
