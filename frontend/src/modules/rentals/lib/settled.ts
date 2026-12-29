import type { Booking } from "../api/rentals";

/** Whether a deposit was taken and has not gone back yet. */
export function holdsDeposit(booking: Booking): boolean {
  const deposit = booking.charges?.deposit;
  return deposit?.held != null && deposit.returned_at == null;
}

/** Everything is back, paid for, and no deposit is held. */
export function isSettled(booking: Booking): boolean {
  return (
    booking.status === "RETURNED" &&
    (booking.charges?.paid ?? true) &&
    !holdsDeposit(booking)
  );
}
