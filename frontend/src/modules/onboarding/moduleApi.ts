/**
 * What the onboarding module publishes to the modules that depend on it: the only file
 * `check:boundaries` lets them import. Add a name when a second module needs it;
 * removing or renaming one breaks them.
 */
// The product profiles, and the preview and apply of a switch between them, for the
// launcher and the workspace settings.
export {
  useProfiles,
  useProfileSwitchApply,
  useProfileSwitchPreview,
} from "./hooks/useOnboarding";
