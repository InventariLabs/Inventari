// The form docs/FRONTEND_MODULE_GUIDE.md gives a module that offers a slot of
// its own, compiled here so `tsc` fails when it stops merging into SlotDataMap
// (slotAugmentation.test.tsx renders the slot). `export {};` makes the file a
// module augmentation; without a top-level import or export TypeScript reads
// the block as a declaration that replaces slotProps.
export {};

declare module "@/lib/moduleRegistry/slotProps" {
  interface SlotDataMap {
    fixture_module_card_extra: { recordId: string };
  }
}
