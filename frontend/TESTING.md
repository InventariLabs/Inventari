# Frontend Testing

This project uses **Vitest** and **React Testing Library** for automated testing.  
E2E tests are written with **Playwright** and run separately.

## Running Tests

In the `frontend` directory:

### Unit & Component Tests (Vitest)

- `npm run test` - Runs tests in watch mode.
- `npm run test:run` - Runs tests once (useful for CI).

### E2E Tests (Playwright)

E2E tests are located in `tests/e2e/` and are **excluded from Vitest**. They
write to whatever database the stack they run against serves, so run them on
the throwaway dev2 stack (ports +100, provisioned on demand) — from the repo
root:

```bash
make test-e2e-isolated
```

A bare `npx playwright test` targets the primary dev frontend instead
(`baseURL` defaults to `http://127.0.0.1:5173`) and pollutes the primary dev
database; reset that stack afterwards if you run it there. `make test-e2e` is
the same target without the isolation.

For visual debugging, with the isolated stack already up:

```bash
cd frontend && VITE_API_URL=http://127.0.0.1:5273 npx playwright test --ui
```

## Test Structure

- `src/test/setup.ts` - Global configuration (MSW, DOM cleanup).
- `src/test/mocks/` - API mocks using MSW.
- `*.test.ts` / `*.test.tsx` - Unit/component test files next to the code being tested or in dedicated folders.
- A test file that needs no document starts with `// @vitest-environment node` (after the `#!` line, if any). It runs without jsdom, Testing Library and the translation catalogs, which makes it cheaper; one that renders, or reaches `window`, leaves the line out.
- `tests/e2e/*.spec.ts` - Playwright E2E tests (excluded from Vitest via `vite.config.ts`).

## API Mocking (MSW)

All API requests are intercepted by Mock Service Worker. Handler definitions are located in `src/test/mocks/handlers.ts`. If you add a new endpoint, remember to add it to the handlers.

`npm run check:test-mocks` (part of `make check-frontend`) refuses a handler for a method and path the API does not have, and a `vi.mock` of a module or export that does not exist. A test of the client itself, with no endpoint of its own in mind, borrows a real route.

## Mock data

Build a response from the factories in `src/test/factories/` (a record, a
category, an organization, a location, a warehouse document). They are typed on
the generated API schema, so a field the server does not send, or a quantity
written as a number, is a type error. `npm run check:test-casts` (part of
`make check-frontend`) counts `as unknown as`, `as any` and `as never` in test
code per file and refuses an increase.

## Waiting

A test does not sleep. `src/test/time.ts` names what to wait for instead:
`findBy…` / `waitFor` for something appearing, `settle()` for "nothing happened
once the app went quiet", `turns()` while the test holds a request open,
`fakeClock()` with `passTime(ms)` for the app's own delay, and `gate()` for a
response the test releases itself.

## Best Practices

1. **Test behavior, not implementation**: Focus on what the user sees (use `screen.getByRole`, `screen.getByText`).
2. **Use `act`**: When changing Zustand state or rendering components, ensure the code is wrapped in `act` (RTL usually does this automatically, but it's worth remembering for stores).
3. **Reset state**: Each test should be independent. We use `server.resetHandlers()` and reset stores in `beforeEach`.