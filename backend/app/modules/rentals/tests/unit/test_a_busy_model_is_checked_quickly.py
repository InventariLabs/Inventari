"""A refused line on a busy model is answered while the form waits.

The booking form asks about a line on every change, and a refused line also
looks for the nearest window that fits. A model whose units are taken back to
back by promises makes that the slowest answer there is, so it is measured
here on a fleet larger than most, built in memory.
"""

from __future__ import annotations

import math
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.modules.equipment.equipment_api import EquipmentAssetDTO
from app.modules.rentals._availability import Fleet, World, checks_for_lines
from app.modules.rentals.models import RentalBooking, RentalBookingLine
from app.modules.rentals.schemas import BookingLineIn

MODEL = 'iPad Air M2'
START = datetime(2099, 1, 5, 9, 0, tzinfo=UTC)
TWO_DAYS = timedelta(days=2)


def _busy_world(units: int, bookings: int) -> tuple[World, datetime]:
    """Two-day promises of one unit each, never more at once than units less one."""
    fleet = Fleet.of(
        [
            EquipmentAssetDTO(id=uuid4(), name=f'{MODEL} {index:02d}', model=MODEL)
            for index in range(units)
        ]
    )
    # Rounded up to the second, so no instant holds one promise too many.
    step = timedelta(seconds=math.ceil(TWO_DAYS.total_seconds() / (units - 1)))
    promises = [
        RentalBooking(
            id=uuid4(),
            status='RESERVED',
            borrower_name=f'Borrower {index}',
            starts_at=START + index * step,
            ends_at=START + index * step + TWO_DAYS,
            created_at=START - timedelta(days=30) + index * timedelta(minutes=1),
            lines=[RentalBookingLine(id=uuid4(), model=MODEL, quantity=1)],
        )
        for index in range(bookings)
    ]
    world = World(
        organization_id=uuid4(),
        starts_at=START,
        ends_at=START + TWO_DAYS + timedelta(days=60),
        now=START - timedelta(days=1),
        assets=fleet.assets,
        assets_by_id=fleet.by_id,
        assets_by_model=fleet.by_model,
        bookings=promises,
    )
    return world, promises[-1].ends_at


def test_every_unit_of_a_busy_model_is_answered_with_the_nearest_free_window() -> None:
    units = 20
    world, last_end = _busy_world(units, bookings=180)
    line = BookingLineIn(model=MODEL, quantity=units)

    began = time.perf_counter()
    [check] = checks_for_lines(world, [line], START, START + TWO_DAYS)
    took = time.perf_counter() - began

    assert not check.ok
    assert check.available == 1
    # One unit stays free under the promises, so all of them are free only
    # from the hour after the last promise ends.
    hours = math.ceil((last_end - START) / timedelta(hours=1))
    assert check.nearest_window is not None
    assert check.nearest_window.starts_at == START + timedelta(hours=hours)
    # The answer took about 110 s before the schedule was made once per ask.
    assert took < 3, f'{took:.1f} s'
