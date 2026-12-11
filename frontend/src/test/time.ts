/**
 * Waiting in a test without waiting on the clock.
 *
 * A test that sleeps for a guessed number of milliseconds costs that time on
 * every run and still fails on a machine slower than the guess. Name what is
 * being waited for instead:
 *
 * - something appearing — `findBy…` / `waitFor`;
 * - nothing happening once the app has gone quiet — `settle()`;
 * - the app's own delay (a debounce, a backoff, a cooldown) — `fakeClock()`
 *   and `passTime(ms)`;
 * - a response that must not arrive yet — `gate()`, awaited by the handler and
 *   opened by the test.
 */
import { act } from "@testing-library/react";
import { afterEach, onTestFinished, vi } from "vitest";
import { server } from "@/test/mocks/server";

// The platform's own timer, held before any test swaps in a fake clock.
const realSetTimeout = globalThis.setTimeout;

/**
 * Turns of the event loop: what is queued runs, no time is waited for. For a
 * handler or a fake that has to answer later than its caller; in a test body
 * use `turns()`, which runs them inside `act`.
 */
export async function nextTurn(count = 1): Promise<void> {
  for (let done = 0; done < count; done++) {
    await new Promise<void>((resolve) => {
      realSetTimeout(resolve, 0);
    });
  }
}

const unanswered = new Set<string>();
server.events.on("request:start", ({ requestId }) => {
  unanswered.add(requestId);
});
server.events.on("request:end", ({ requestId }) => {
  unanswered.delete(requestId);
});
// A request a test leaves hanging on purpose is not the next test's business.
afterEach(() => unanswered.clear());

// Turns in a row with nothing unanswered: room for an answer to be parsed, for
// the render it causes, and for a request that render starts in turn.
const QUIET_TURNS = 10;
const MAX_TURNS = 3000;

/**
 * Turns of the event loop until *ready* holds, inside `act`.
 *
 * A dynamic import resolves on the real queue, which `passTime` does not move
 * while the test runs a fake clock, and `vi.waitFor` keeps advancing the fake
 * one. Use this for the state an import produces: the wait ends when the state
 * is there, not after a guessed number of turns.
 */
export async function until(ready: () => boolean): Promise<void> {
  for (let done = 0; done < MAX_TURNS; done++) {
    if (ready()) return;
    await act(async () => {
      await nextTurn();
    });
  }
  throw new Error(
    `until(): the state did not arrive after ${MAX_TURNS} turns of the event loop`,
  );
}

async function turn(): Promise<void> {
  // Under a fake clock the app's zero-delay callbacks are queued on that clock.
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1);
  await nextTurn();
}

/**
 * Lets the app go quiet: every request it sent is answered and what the
 * answers set off has run. For the assertion that something did *not* happen.
 * A request held open by the test never settles — use `turns()` there.
 */
export async function settle(): Promise<void> {
  await act(async () => {
    let quiet = 0;
    for (let count = 0; quiet < QUIET_TURNS; count++) {
      if (count === MAX_TURNS) {
        throw new Error(
          `settle(): the app is still asking after ${MAX_TURNS} turns ` +
            `(${unanswered.size} unanswered)`,
        );
      }
      await turn();
      quiet = unanswered.size === 0 ? quiet + 1 : 0;
    }
  });
}

/** A fixed number of turns, for a state in which a request is held open. */
export async function turns(count = QUIET_TURNS): Promise<void> {
  await act(async () => {
    for (let done = 0; done < count; done++) await turn();
  });
}

/**
 * Puts the running test on a clock it moves itself, until it finishes. Call it
 * in the test or in a `beforeEach`, before the code under test sets its timer.
 * The clock still advances with the real one, so `waitFor` and `findBy…` keep
 * polling; a test that types with `userEvent` passes
 * `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`.
 */
export function fakeClock(): void {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

/** Moves the fake clock `ms` forward, running what falls due on the way. */
export async function passTime(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** A promise the test resolves by hand, to hold a response back. */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
