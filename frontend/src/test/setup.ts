import "@testing-library/jest-dom/vitest";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { server } from "./mocks/server";

import "./mocks/reactQuery";
import "./mocks/lucide";

// No module is registered here, and nothing else of the application is
// imported: what this file imports is related to every test file, so
// `vitest related` would answer a change to any of it with the whole suite.
// A test that needs a module's registration imports its `module.ts` itself.

import baselineFile from "./console-baseline.json";
import {
  assertNoUnexpected,
  createConsoleGate,
  writeObservations,
  type ConsoleBaseline,
} from "./consoleGate";

// Enable React 18 act environment so async state updates from 3rd-party
// components (Radix, sonner Toaster in AllTheProviders) are treated as
// wrapped in act(...). Eliminates "not configured to support act(...)" warnings.
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// A file that opens with `// @vitest-environment node` has no document: it
// renders nothing and pays for neither Testing Library nor the catalogs.
const testingLibrary =
  typeof window === "undefined"
    ? undefined
    : await import("@testing-library/react");
if (testingLibrary) {
  await import("./mocks/i18n");
  await import("./mocks/browser");
}

// A green run that printed React warnings is not a green run — the gate
// (consoleGate.ts) takes over console.error and React's console.warn, absorbs
// what the baseline recorded, and fails the test on anything else. Messages
// outside the gate — another library's console.warn — pass through untouched.
const gate = createConsoleGate(
  (baselineFile as { entries: ConsoleBaseline }).entries,
);
const originalConsoleError = console.error.bind(console);
const originalConsoleWarn = console.warn.bind(console);

console.error = (...args: unknown[]) => {
  if (gate.record("error", args) !== "pass") return;
  originalConsoleError(...args);
};

console.warn = (...args: unknown[]) => {
  if (gate.record("warn", args) !== "pass") return;
  originalConsoleWarn(...args);
};

testingLibrary?.configure({ asyncUtilTimeout: 5000 });

beforeAll(() => server.listen({ onUnhandledFrame: "warn" }));

beforeEach(() => {
  gate.beginTest(expect.getState().testPath ?? "");
});

afterAll(() => {
  server.close();
  const beforeAnyTest = gate.endFile();
  if (process.env.CONSOLE_BASELINE_WRITE) {
    writeObservations(gate.observations());
  } else {
    assertNoUnexpected(beforeAnyTest);
  }
});

afterEach(() => {
  testingLibrary?.cleanup();
  // Per-tab memory must not carry a count from one test into the next.
  if (testingLibrary) window.sessionStorage.clear();
  server.resetHandlers();
  vi.clearAllMocks();
  if (testingLibrary && typeof window.location === "object") {
    (window.location as unknown as Record<string, unknown>).href =
      "http://localhost:3000/";
  }
  const unexpected = gate.endTest();
  if (!process.env.CONSOLE_BASELINE_WRITE) assertNoUnexpected(unexpected);
});
