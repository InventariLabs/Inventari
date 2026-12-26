"""Scheduled stock reconciliation: drift measured on a cycle, not on demand.

Runs the two-pair comparison, logs it, stores it for the screen's "previous"
figures, and warns the organization's admins when a drift appears or changes,
then weekly while it stands. A clean pass is stored and warns nobody.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PreviousMeasurementDTO
from app.core.logging import get_logger
from app.i18n.service import SUPPORTED_LANGUAGES, get_error_message

logger = get_logger(__name__)

_ZERO = Decimal('0')

#: The settings key the previous pass is stored under: the warning's "changed?"
#: check and the screen's "previous" read the same record.
_SIGNATURE_KEY = 'reconciliation_drift_signature'

#: The warning's copy per language, from the core catalogue so it names the tabs
#: as the interface does. The notification service falls back to English for an
#: unknown language.
_DRIFT_TITLE: dict[str, str] = {
    str(lang): get_error_message('reconciliation_drift_title', lang)
    for lang in SUPPORTED_LANGUAGES
}
_DRIFT_CONTENT: dict[str, str] = {
    str(lang): get_error_message('reconciliation_drift_content', lang)
    for lang in SUPPORTED_LANGUAGES
}
_STANDING_TITLE: dict[str, str] = {
    str(lang): get_error_message('reconciliation_drift_standing_title', lang)
    for lang in SUPPORTED_LANGUAGES
}
_STANDING_CONTENT: dict[str, str] = {
    str(lang): get_error_message('reconciliation_drift_standing_content', lang)
    for lang in SUPPORTED_LANGUAGES
}

#: Each pair named as the reconciliation screen names it, keyed by the figure
#: that counts it. The warning lists only the pairs that disagree.
_PAIR_PHRASES: dict[str, dict[str, str]] = {
    figure: {
        str(lang): get_error_message(message_key, lang) for lang in SUPPORTED_LANGUAGES
    }
    for figure, message_key in (
        ('quant_move_drift_count', 'reconciliation_pair_quant_ledger'),
        ('layer_quant_drift_count', 'reconciliation_pair_layer_quant'),
    )
}

#: The figures a pass stores and builds its signature from.
_FIGURES = frozenset(
    {
        'quant_move_drift_count',
        'quant_move_drift_total',
        'layer_quant_drift_count',
        'layer_quant_drift_total',
    }
)

#: How long a drift may stand unchanged before the admins are warned again.
_STANDING_REMINDER = timedelta(days=7)

#: The scheduler ticks at this interval and on every backend start, so a stored
#: pass younger than this is not repeated.
RECONCILIATION_INTERVAL = timedelta(hours=6)

#: Ticks jitter by seconds; a pass 5 h 59 min old must not wait another interval.
_DUE_SLACK = timedelta(minutes=5)


def _signature_of(figures: dict[str, Any]) -> str:
    return '|'.join(str(figures[key]) for key in sorted(figures) if key in _FIGURES)


def _encode_measurement(
    measured_at: datetime, figures: dict[str, Any], alerted_at: datetime
) -> str:
    """This pass's figures, when it ran, and when the admins were last told.

    Values are stored as strings, as a float would lose the ``numeric`` totals.
    The weekly reminder counts from ``alerted_at``.
    """
    return json.dumps(
        {
            'measured_at': measured_at.isoformat(),
            'alerted_at': alerted_at.isoformat(),
            'figures': {key: str(value) for key, value in figures.items()},
        }
    )


def _decode_measurement(raw: object) -> tuple[str, str | None, str | None]:
    """The stored record as ``(signature, measured_at, alerted_at)``.

    A record may be a bare signature string or lack ``alerted_at``. Figures the
    job does not measure are dropped from the signature, so a standing drift
    does not read as new. A missing or non-string value reads as never measured
    and is overwritten.
    """
    if not raw or not isinstance(raw, str):
        return '', None, None
    if raw.startswith('{'):
        payload = json.loads(raw)
        stored: dict[str, str] = payload.get('figures', {})
        return (
            '|'.join(stored[key] for key in sorted(stored) if key in _FIGURES),
            payload.get('measured_at'),
            payload.get('alerted_at'),
        )
    return raw, None, None


def _has_drift(figures: dict[str, Any]) -> bool:
    return any(v for k, v in figures.items() if k.endswith('_count'))


def _drift_content(figures: dict[str, Any], *, standing: bool) -> dict[str, str]:
    """The warning's sentence in every language, naming the pairs that disagree."""
    table = _STANDING_CONTENT if standing else _DRIFT_CONTENT
    return {
        lang: text.format(
            pairs='; '.join(
                phrases[lang].format(count=figures[figure])
                for figure, phrases in _PAIR_PHRASES.items()
                if figures[figure]
            )
        )
        for lang, text in table.items()
    }


def decode_previous_measurement(raw: object) -> PreviousMeasurementDTO | None:
    """The stored pass as the DTO the public API hands to the screen.

    None for anything without a timestamp (nothing stored, a bare signature,
    another shape), which must not fail the screen.
    """
    if not isinstance(raw, str) or not raw.startswith('{'):
        return None
    payload = json.loads(raw)
    figures: dict[str, str] = payload.get('figures', {})
    measured_at = payload.get('measured_at')
    if not measured_at:
        return None
    return PreviousMeasurementDTO(
        measured_at=datetime.fromisoformat(measured_at),
        quant_move_drift_count=int(figures['quant_move_drift_count']),
        quant_move_drift_total=Decimal(figures['quant_move_drift_total']),
        layer_quant_drift_count=int(figures['layer_quant_drift_count']),
        layer_quant_drift_total=Decimal(figures['layer_quant_drift_total']),
    )


async def read_previous_measurement_async(
    db: AsyncSession, organization_id: UUID
) -> PreviousMeasurementDTO | None:
    """What the previous scheduled pass measured, for the screen to show."""
    from app.services.module_settings_service import read_module_setting_async

    stored = await read_module_setting_async(
        db, organization_id, 'core', _SIGNATURE_KEY
    )
    return decode_previous_measurement(stored)


async def reconcile_organization_async(
    db: AsyncSession, organization_id: UUID
) -> dict[str, Any]:
    """Run both pair comparisons for one organization and log them.

    Returns the figures as a plain dict. Alerting and storing live outside the
    read-model, so the endpoint stays a pure read.
    """
    from app.services.analytics.reconciliation import get_reconciliation_async

    result = await get_reconciliation_async(db, organization_id)
    figures = {
        'quant_move_drift_count': result.quant_move_drift_count or 0,
        'quant_move_drift_total': result.quant_move_drift_total or _ZERO,
        'layer_quant_drift_count': result.layer_quant_drift_count or 0,
        'layer_quant_drift_total': result.layer_quant_drift_total or _ZERO,
    }
    if _has_drift(figures):
        logger.warning(
            '[reconciliation] stock drift measured',
            extra={'organization_id': str(organization_id), **figures},
        )
    else:
        logger.info(
            '[reconciliation] stock reconciled clean',
            extra={'organization_id': str(organization_id), **figures},
        )
    return figures


async def _record_pass_and_alert_admins_async(
    db: AsyncSession,
    organization_id: UUID,
    figures: dict[str, Any],
    measured_at: datetime,
) -> None:
    """Store this pass; warn the admins when a drift appears, changes or stands.

    Written every pass, so the screen's "previous" is the last measurement, not
    the last change. Only figures are compared, not timestamps, so a standing
    drift warns again only after :data:`_STANDING_REMINDER` ("still standing");
    a record without ``alerted_at`` starts that clock now.

    Only a drift warns: a clean or first pass without one is stored silently, so
    a drift that returns later warns again. Each admin reads their
    ``preferred_language``.
    """
    from app.services.module_settings_service import (
        read_module_setting_async,
        write_module_settings_async,
    )

    signature = _signature_of(figures)
    previous_signature, _, previous_alert = _decode_measurement(
        await read_module_setting_async(db, organization_id, 'core', _SIGNATURE_KEY)
    )
    alerted_at = (
        datetime.fromisoformat(previous_alert) if previous_alert else measured_at
    )
    if _has_drift(figures):
        if previous_signature != signature:
            await _warn_admins_async(db, organization_id, figures, standing=False)
            alerted_at = measured_at
        elif measured_at - alerted_at >= _STANDING_REMINDER:
            await _warn_admins_async(db, organization_id, figures, standing=True)
            alerted_at = measured_at
    await write_module_settings_async(
        db,
        organization_id,
        'core',
        {_SIGNATURE_KEY: _encode_measurement(measured_at, figures, alerted_at)},
    )


async def _warn_admins_async(
    db: AsyncSession, organization_id: UUID, figures: dict[str, Any], *, standing: bool
) -> None:
    """One warning to every admin, in their language: found, or still there."""
    from app.services.notification_service import NotificationService

    await NotificationService.notify_org_admins_async(
        db,
        organization_id,
        title=_STANDING_TITLE if standing else _DRIFT_TITLE,
        content=_drift_content(figures, standing=standing),
        notification_type='warning',
        # The frontend route of the reconciliation screen.
        link='/inventory/stats/reconciliation',
    )


async def _is_due_async(db: AsyncSession, organization_id: UUID, now: datetime) -> bool:
    """Whether the last stored pass is old enough to repeat.

    No stored pass, or one without a timestamp, is due.
    """
    previous = await read_previous_measurement_async(db, organization_id)
    if previous is None:
        return True
    return now - previous.measured_at >= RECONCILIATION_INTERVAL - _DUE_SLACK


async def run_reconciliation_once() -> None:
    """One pass over every organization: measure, log, store, alert on change.

    Organizations measured within the last interval are skipped, so a restart
    or another worker does not measure them all again.
    """
    from app.core import db_facade
    from app.models.organization import Organization

    if db_facade.AsyncSessionLocal is None:
        logger.warning('[reconciliation] session factory unavailable; skipped')
        return

    async with db_facade.AsyncSessionLocal() as db:
        org_ids = (
            await db.scalars(select(Organization.id).order_by(Organization.id))
        ).all()
        now = datetime.now(UTC)
        for organization_id in org_ids:
            try:
                if not await _is_due_async(db, organization_id, now):
                    continue
                figures = await reconcile_organization_async(db, organization_id)
                await _record_pass_and_alert_admins_async(
                    db, organization_id, figures, datetime.now(UTC)
                )
                await db.commit()
            except Exception:  # one broken org must not stop the others
                logger.exception(
                    '[reconciliation] failed for organization %s', organization_id
                )
                await db.rollback()
