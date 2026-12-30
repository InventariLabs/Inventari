/**
 * A field drawn as a line to write on: a dashed rule under the words, always
 * there, so a page that reads as a document shows what can be changed.
 */
export const WRITING_LINE =
  "rounded-none border-0 border-b border-dashed border-primary-600/60 bg-transparent px-0 focus-visible:border-solid focus-visible:border-primary-600";

/** A field's classes for its `line` look, with the field's own sizing. */
export const writingLineClasses = (on: boolean | undefined, sizing: string) =>
  on ? [WRITING_LINE, sizing] : undefined;
