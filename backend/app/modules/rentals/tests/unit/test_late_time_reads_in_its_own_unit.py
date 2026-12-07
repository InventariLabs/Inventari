"""How late a loan reads: minutes, hours or days by the size of the delay."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app.modules.rentals._availability import late_minutes
from app.modules.rentals._reminders import late_text

#: The promised hour of the finding that opened this: 17:30, nine minutes
#: before the reminder said a whole day had passed. A past date, because the
#: clock check reads any date after today as one it will overtake.
DUE = datetime(2024, 12, 7, 17, 30, tzinfo=UTC)


class TestLateMinutes:
    def test_a_loan_not_due_yet_is_not_late(self) -> None:
        now = datetime(2024, 11, 26, 10, 0, tzinfo=UTC)
        assert late_minutes(datetime(2024, 11, 26, 11, 0, tzinfo=UTC), now) == 0

    def test_a_loan_counts_nothing_at_the_minute_it_is_due(self) -> None:
        now = datetime(2024, 11, 26, 10, 0, tzinfo=UTC)
        assert late_minutes(now, now) == 0

    def test_the_first_second_past_the_window_reads_one_minute(self) -> None:
        assert late_minutes(DUE, DUE + timedelta(seconds=1)) == 1

    def test_nine_minutes_behind_reads_nine(self) -> None:
        assert late_minutes(DUE, DUE + timedelta(minutes=9)) == 9

    def test_whole_minutes_do_not_round_up(self) -> None:
        assert late_minutes(DUE, DUE + timedelta(minutes=9, seconds=59)) == 9

    def test_a_day_and_two_hours_reads_the_minutes_behind(self) -> None:
        assert late_minutes(DUE, DUE + timedelta(hours=26)) == 26 * 60


@pytest.mark.parametrize(
    ('lang', 'minutes', 'hours', 'days', 'compound'),
    [
        ('en', '9 minutes', '5 hours', '3 days', '1 day 2 hours'),
        ('pl', '9 minut', '5 godz.', '3 dni', '1 dzień 2 godz.'),
        ('de', '9 Minuten', '5 Stunden', '3 Tage', '1 Tag 2 Stunden'),
        ('fr', '9 minutes', '5 heures', '3 jours', '1 jour 2 heures'),
        ('es', '9 minutos', '5 horas', '3 días', '1 día 2 horas'),
        ('pt', '9 minutos', '5 horas', '3 dias', '1 dia 2 horas'),
    ],
)
def test_late_text_reads_in_minutes_hours_or_days(
    lang: str,
    minutes: str,
    hours: str,
    days: str,
    compound: str,
) -> None:
    assert late_text(DUE, DUE + timedelta(minutes=9), lang) == minutes
    assert late_text(DUE, DUE + timedelta(hours=5), lang) == hours
    assert late_text(DUE, DUE + timedelta(days=3), lang) == days
    assert late_text(DUE, DUE + timedelta(hours=26), lang) == compound
