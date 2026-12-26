# architecture: core_service_direct_db
# Core service with direct DB access. Writes are flush-only: the caller owns the
# commit (app/core/public_api/__init__.py).

from calendar import monthrange
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import LimitReachedError, ServiceRejectionError
from app.core.logging import get_logger
from app.models.ai_usage_log import AIUsageLog
from app.models.organization import Organization
from app.services.system_settings_service import (
    estimate_cost_async,
    get_default_org_limits_async,
)

logger = get_logger(__name__)


async def log_ai_usage_async(
    db: AsyncSession,
    user_id: UUID | None,
    organization_id: UUID,
    model_name: str,
    provider: str,
    action_type: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    total_tokens: int = 0,
    estimated_cost_usd: float = 0.0,
    cost_is_estimated: bool = False,
) -> AIUsageLog:
    """Write an AI usage log entry. Flushes but does NOT commit.

    The caller owns the commit. The row is written in a savepoint, so a
    best-effort caller can catch the error and go on. *user_id* is None when
    nobody was logged in (connection tests, background jobs).
    ``log_llm_usage_async`` commits the row in its own session, so that it
    survives a request ending in an error after the provider charged for it.
    """
    log_entry = AIUsageLog(
        user_id=user_id,
        organization_id=organization_id,
        model_name=model_name,
        provider=provider,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        estimated_cost_usd=estimated_cost_usd,
        cost_is_estimated=cost_is_estimated,
        action_type=action_type,
    )
    async with db.begin_nested():
        db.add(log_entry)
        await db.flush()
    await db.refresh(log_entry)
    return log_entry


def _current_month_range() -> tuple[datetime, datetime]:
    now = datetime.now(UTC)
    _, last_day = monthrange(now.year, now.month)
    start = datetime(now.year, now.month, 1)
    end = datetime(now.year, now.month, last_day, 23, 59, 59)
    return start, end


class AIUsageLimitExceededError(ServiceRejectionError):
    """The organization has reached the ceiling this call would draw on.

    A ``ValueError`` (AGENTS.md §Backend.3) answered 429, carrying as fields which
    ceiling fired (``limit_key``), the use, the limit and the period.
    """

    status_code = 429

    def __init__(
        self,
        message: str | None = None,
        *,
        limit_key: str,
        used: int,
        limit: int,
        period_start: datetime,
        period_end: datetime,
    ) -> None:
        key = (
            'ai_usage_limit_exceeded_scans'
            if limit_key == 'ai_scans_monthly'
            else 'ai_usage_limit_exceeded_requests'
        )
        super().__init__(
            key,
            used=used,
            limit=limit,
            period=' – '.join(
                (period_start.date().isoformat(), period_end.date().isoformat())
            ),
        )
        # Preserve the constructor's existing explicit-message form for callers.
        if message is not None:
            self.args = (message,)
        self.limit_key = limit_key
        self.used = used
        self.limit = limit
        self.period_start = period_start
        self.period_end = period_end

    @property
    def code(self) -> str:
        return 'AI_USAGE_LIMIT_EXCEEDED'

    @property
    def details(self) -> dict[str, object]:
        return {
            'limit_key': self.limit_key,
            'used': self.used,
            'limit': self.limit,
            'period_start': self.period_start.date().isoformat(),
            'period_end': self.period_end.date().isoformat(),
        }


async def get_org_limits_async(
    db: AsyncSession, organization_id: UUID
) -> dict[str, Any]:
    """Async: return effective AI limits for *organization_id*."""
    org = (await db.scalars(select(Organization).filter_by(id=organization_id))).first()
    defaults = await get_default_org_limits_async(db)

    if org and org.settings and isinstance(org.settings, dict):
        org_limits = org.settings.get('limits', {})
        if org_limits is not None:
            return {key: org_limits.get(key, defaults.get(key)) for key in defaults}
    return defaults


async def check_ai_limit_async(
    db: AsyncSession, organization_id: UUID, action_type: str
) -> None:
    """Raise AIUsageLimitExceededError if the org is at its limit this month."""
    limits = await get_org_limits_async(db, organization_id)
    start, end = _current_month_range()

    requests_limit = limits.get('ai_requests_monthly')
    if requests_limit is not None:
        current_requests = (
            await db.scalar(
                select(func.count(AIUsageLog.id)).where(
                    AIUsageLog.organization_id == organization_id,
                    AIUsageLog.created_at >= start,
                    AIUsageLog.created_at <= end,
                )
            )
        ) or 0
        if current_requests >= requests_limit:
            raise AIUsageLimitExceededError(
                limit_key='ai_requests_monthly',
                used=current_requests,
                limit=requests_limit,
                period_start=start,
                period_end=end,
            )

    if action_type == 'extract_label':
        scans_limit = limits.get('ai_scans_monthly')
        if scans_limit is not None:
            current_scans = (
                await db.scalar(
                    select(func.count(AIUsageLog.id)).where(
                        AIUsageLog.organization_id == organization_id,
                        AIUsageLog.action_type == 'extract_label',
                        AIUsageLog.created_at >= start,
                        AIUsageLog.created_at <= end,
                    )
                )
            ) or 0
            if current_scans >= scans_limit:
                raise AIUsageLimitExceededError(
                    limit_key='ai_scans_monthly',
                    used=current_scans,
                    limit=scans_limit,
                    period_start=start,
                    period_end=end,
                )


async def count_usage_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    since: datetime,
    action_type: str | None = None,
) -> int:
    """Count AI usage records for an organization since a given timestamp.

    Used by modules to check monthly usage against limits.
    """
    stmt = select(func.count(AIUsageLog.id)).where(
        AIUsageLog.organization_id == organization_id,
        AIUsageLog.created_at >= since,
    )
    if action_type is not None:
        stmt = stmt.where(AIUsageLog.action_type == action_type)

    result = await db.scalar(stmt)
    return result or 0


async def enforce_ai_limit_async(
    db: AsyncSession,
    organization_id: UUID,
    action_type: str,
    *,
    check: Callable[[AsyncSession, UUID, str], Awaitable[None]] | None = None,
) -> None:
    """Gate a billable AI call: over the ceiling it refuses (429), but an outage
    of the counter lets the call through rather than take the feature down.

    ``check`` is the counter to ask; the public facade passes its own
    ``check_limit_async`` so that stays the one place to substitute it.
    """
    try:
        await (check or check_ai_limit_async)(db, organization_id, action_type)
    except AIUsageLimitExceededError as exc:
        raise LimitReachedError(exc) from exc
    except Exception as exc:  # noqa: BLE001 — best-effort limit check, see the docstring
        logger.warning('AI limit check failed (non-blocking): %s', exc)


async def log_llm_usage_async(
    db: Any,
    user_id: UUID | str | None,
    organization_id: UUID | str | None,
    response: Any,
    action_type: str,
    client: Any | None = None,
    *,
    estimate_cost: Callable[..., Awaitable[tuple[float, bool]]] | None = None,
    log_usage: Callable[..., Awaitable[object]] | None = None,
) -> None:
    """Best-effort LLM usage logging shared by vision and recipes.

    The row is written and committed in its own session on the same engine, so a
    request ending in an error after the provider answered still records the
    tokens charged; an unanswered call writes nothing. A call without a user is
    recorded too, or cost stats and the monthly limit would miss real spend.

    That session sees only committed data: commit a new organization or user
    before logging its usage, or the foreign key fails and is merely logged.

    *response* is an ``LlmResponse``, duck-typed to avoid core/llm imports here;
    *client* is the adapter that made the call and names the provider.
    ``estimate_cost`` and ``log_usage`` are the writers; the public facade passes
    its own so they stay substitutable.
    """
    estimate = estimate_cost or estimate_cost_async
    write_ledger = log_usage or log_ai_usage_async
    usage = getattr(response, 'usage', None)
    if not (db and organization_id and usage):
        return
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id
    org_uuid = (
        UUID(organization_id) if isinstance(organization_id, str) else organization_id
    )
    if org_uuid is None:
        return
    try:
        raw = getattr(response, 'raw', None)
        raw_model = raw.get('model', '') if isinstance(raw, dict) else ''
        usage_dict: dict[str, Any] = dict(usage)
        details = usage_dict.get('prompt_tokens_details')
        prompt_tokens = int(usage_dict.get('prompt_tokens', 0) or 0)
        completion_tokens = int(usage_dict.get('completion_tokens', 0) or 0)
        cached_tokens = (
            int(details.get('cached_tokens', 0) or 0)
            if isinstance(details, dict)
            else 0
        )
        provider = getattr(client, 'connection_provider', None) or 'unknown'
        from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

        # An async sessionmaker needs the engine (``bind``, not ``get_bind``). A
        # session bound to a connection, or unbound, cannot give the ledger its
        # own transaction.
        bind = getattr(db, 'bind', None)
        if not isinstance(bind, AsyncEngine):
            raise RuntimeError(
                'the request session is not engine-bound, so the usage '
                'ledger cannot open its own session on the same engine'
            )
        ledger_factory = async_sessionmaker(bind=bind, expire_on_commit=False)
        async with ledger_factory() as ledger_db:
            provider_cost = usage_dict.get('total_cost') or usage_dict.get('cost')
            if provider_cost:
                actual_cost = float(provider_cost)
                cost_is_estimated = False
            else:
                actual_cost, cost_is_estimated = await estimate(
                    ledger_db,
                    raw_model,
                    prompt_tokens,
                    completion_tokens,
                    cached_tokens,
                )

            await write_ledger(
                db=ledger_db,
                user_id=user_uuid,
                organization_id=org_uuid,
                model_name=raw_model,
                provider=provider,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=int(usage_dict.get('total_tokens', 0) or 0),
                estimated_cost_usd=actual_cost,
                cost_is_estimated=cost_is_estimated,
                action_type=action_type,
            )
            await ledger_db.commit()
    except Exception as log_err:  # noqa: BLE001 — best-effort logging
        logger.error('[AI-LOG] Failed to log usage: %s', log_err)
