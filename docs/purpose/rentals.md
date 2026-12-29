# Rentals

## Job
"Promise a thing for a window, hand it out when the window starts, take it back when it
ends — and show at a glance what is late, what goes out today and what cannot be booked."

## Whose job
The person at the desk hands equipment out and takes it back; whoever plans the week reserves
it; a manager sets the buffers between bookings and blocks a unit for service. A borrower never
opens the module: a customer may see the page the organization publishes and ask for things
there, without an account.

## Inside the boundary
Bookings with a window, a borrower and lines (one asset, a model and a count, or a kit);
availability per asset and per model, with the buffer hours a model or a category needs before
and after a booking; kits, named sets of assets and models that are booked as one line and handed
out with one scan of the kit's code; clients, added with a name alone by whoever makes bookings
and kept as partners so the next booking joins the same history; charging for whoever sets
prices — price by period, deposit, late fee, a numbered quote and agreement the client confirms
by link; a page the organization may publish with the things it chooses, their prices and free
days, and the requests customers send through it, which a person accepts into a booking or
declines; manual and service blocks; pickup and return, which reach the
equipment register's check-out and check-in through its public API, never its services; return in
parts, each unit with its own condition; extending a booking when the time is free; the derived
overdue state, e-mail reminders and a today view of pickups, returns and late loans; a calendar
grouped by model with an "any unit" row for bookings not yet resolved to a unit.

## Outside the boundary
**What an asset is, and who holds it.** The equipment module owns the register, the status
machine, the hand-out record and the return condition; rentals says *when* a thing is promised
and asks equipment to hand it out. **Moving money** — card payments, payment links, invoices,
credit notes and a register of payments — is not part of this module: what was taken, returned
or paid is marked by hand.

## Own concepts / Borrowed
**Own:** booking, booking line, the unit a line resolves to, kit, block, buffer rule,
availability, the customer page's settings and the request.
**Borrowed:** the asset and its model, serial and category (from `equipment_api`); the partner or
member who borrows (from CoreAPI); the hand-out itself (equipment's assignment).

## Deliberately not done
- **No price without a price list.** An organization that lends sees no money, agreement or
  document number on its bookings.
- **No stored "late" status.** A booking is late when its window has passed and it has not come
  back; the state is read, so no job can leave it disagreeing with the clock.
- **No partial pickup.** A pickup is confirmed only when every line is scanned or chosen. A
  return may come in parts: the units still out keep the booking handed out.
- **No stored availability for a kit.** It is read from its members, so a kit is free exactly
  when all of them are.
- **A request reserves nothing.** It holds no unit and does not lower what shows as free;
  only a saved booking does.
- **No overbooking.** Two requests for one asset and an overlapping window cannot both succeed:
  the check and the write share one transaction under an advisory lock.

## Switched off
The equipment module must stay on: a booking has nothing to hand out without it. With rentals
switched off, equipment keeps working exactly as before — its assignments are not bookings, and
nothing in the register depends on this module's tables.
