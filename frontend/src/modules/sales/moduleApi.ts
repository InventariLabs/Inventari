/**
 * What the sales module publishes to the modules that depend on it.
 *
 * `check:boundaries` counts every import of a module's internals as an edge;
 * this file is the one it lets through. A name is added here when a second
 * module needs it, and removing or renaming one is a breaking change for
 * them (docs/FRONTEND_MODULE_GUIDE.md, "Depending on another module").
 */
