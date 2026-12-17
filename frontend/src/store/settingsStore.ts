import { create } from "zustand";
import { persist } from "zustand/middleware";

/** A label's width and height in millimetres. */
export interface LabelSize {
  width: number;
  height: number;
}

interface LabelSizeSource {
  defaultLabelWidth: number;
  defaultLabelHeight: number;
  labelSizeWithDescription: LabelSize | null;
  labelSizeWithoutDescription: LabelSize | null;
}

/** The size remembered for this content, or the default when none is yet. */
export function labelSizeFor(
  state: LabelSizeSource,
  withDescription: boolean,
): LabelSize {
  const remembered = withDescription
    ? state.labelSizeWithDescription
    : state.labelSizeWithoutDescription;
  return (
    remembered ?? {
      width: state.defaultLabelWidth,
      height: state.defaultLabelHeight,
    }
  );
}

interface SettingsState {
  publicUrl: string;
  setPublicUrl: (url: string) => void;
  defaultLabelWidth: number;
  defaultLabelHeight: number;
  setLabelDefaults: (width: number, height: number) => void;
  /** The last size a QR label was printed or downloaded at, by whether it
   *  carries a description. Null until one is used in this browser. */
  labelSizeWithDescription: LabelSize | null;
  labelSizeWithoutDescription: LabelSize | null;
  rememberLabelSize: (
    withDescription: boolean,
    width: number,
    height: number,
  ) => void;
  defaultLabelPrefix: string;
  defaultStoragePrefix: string;
  setPrefixes: (labelPrefix: string, storagePrefix: string) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      publicUrl: window.location.origin,
      setPublicUrl: (publicUrl) => set({ publicUrl }),
      defaultLabelWidth: 50,
      defaultLabelHeight: 24,
      setLabelDefaults: (defaultLabelWidth, defaultLabelHeight) =>
        set({ defaultLabelWidth, defaultLabelHeight }),
      labelSizeWithDescription: null,
      labelSizeWithoutDescription: null,
      rememberLabelSize: (withDescription, width, height) =>
        set(
          withDescription
            ? { labelSizeWithDescription: { width, height } }
            : { labelSizeWithoutDescription: { width, height } },
        ),
      defaultLabelPrefix: "STM",
      defaultStoragePrefix: "LOC",
      setPrefixes: (defaultLabelPrefix, defaultStoragePrefix) =>
        set({ defaultLabelPrefix, defaultStoragePrefix }),
    }),
    {
      name: "inventari-settings",
      onRehydrateStorage: () => (state) => {
        // Always sync publicUrl with current origin after hydration
        if (state) {
          state.publicUrl = window.location.origin;
        }
      },
    },
  ),
);
