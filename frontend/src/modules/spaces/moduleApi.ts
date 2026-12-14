/**
 * What the spaces module publishes to the modules that depend on it.
 *
 * `check:boundaries` counts every import of a module's internals as an edge;
 * this file is the one it lets through.
 */
// The archived locations, which equipment shows under its own navigation for
// the places its screen archives.
export { default as ArchivedStoragesPage } from "./pages/ArchivedStoragesPage";
