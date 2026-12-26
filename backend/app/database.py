import sqlite3
from collections.abc import AsyncGenerator
from decimal import Decimal

from sqlalchemy import create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import settings

# Configure engine based on database type
connect_args = {}
poolclass = None

if 'sqlite' in settings.DATABASE_URL:
    # Register Decimal adapters for SQLite
    sqlite3.register_adapter(Decimal, lambda d: str(d))
    sqlite3.register_converter('DECIMAL', lambda v: Decimal(v.decode()))

    connect_args = {'check_same_thread': False, 'detect_types': sqlite3.PARSE_DECLTYPES}
    poolclass = StaticPool
    engine = create_engine(
        settings.DATABASE_URL,
        connect_args=connect_args,
        poolclass=poolclass,
        echo=settings.SQL_ECHO,
    )
else:
    # Dev connects straight to Postgres; prod sits behind PgBouncer (transaction
    # pooling), and the per-worker pools are sized for it.
    #
    # Per gunicorn worker: sync pool 20+10=30, async pool 10+10=20 (see
    # init_async_engine) → 50. Total demand = WEB_CONCURRENCY × 50 × replicas; it must
    # stay below PgBouncer's MAX_CLIENT_CONN. PgBouncer's DEFAULT_POOL_SIZE caps the
    # server side and must leave headroom under Postgres max_connections. Prod (4x
    # gunicorn, 1 replica): 200 client conn → DEFAULT_POOL_SIZE=30 → PG max=50. See
    # docs/SCALING.md before adding a second replica.
    engine = create_engine(
        settings.DATABASE_URL,
        echo=settings.SQL_ECHO,
        pool_size=20,
        max_overflow=10,
        pool_timeout=10,
        pool_pre_ping=True,
        pool_recycle=300,
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def _build_async_url(sync_url: str) -> str:
    if sync_url.startswith('postgresql://'):
        return sync_url.replace('postgresql://', 'postgresql+asyncpg://', 1)
    raise RuntimeError(
        f'Async engine only supports PostgreSQL (postgresql://). Got: {sync_url[:40]}...'
    )


# Created inside the lifespan, so the pool binds to the running event loop and not to
# the import-time one.
async_engine = None
AsyncSessionLocal = None


def init_async_engine() -> None:
    """Create async engine and session factory. Call once during lifespan startup."""
    global async_engine, AsyncSessionLocal
    async_engine = create_async_engine(
        _build_async_url(settings.DATABASE_URL),
        echo=settings.SQL_ECHO,
        pool_size=10,
        max_overflow=10,
        pool_timeout=30,
        pool_recycle=300,
        pool_pre_ping=True,
        # With the cache off, no statement is kept that the pooler may have moved to
        # another server connection. It does not stop PgBouncer from sharing one
        # prepared statement among clients that prepare the same text; the database's
        # plan_cache_mode keeps such a statement planned for each organization
        # (docker-compose.prod.yml).
        connect_args={
            'prepared_statement_cache_size': 0,
        },
    )
    AsyncSessionLocal = async_sessionmaker(
        async_engine, class_=AsyncSession, expire_on_commit=False
    )


# ── Sync session (kept for backward compatibility) ──────────────────────

# Products Database (OFF)
products_engine = None
ProductsSessionLocal = None

if settings.PRODUCTS_DATABASE_URL:
    products_engine = create_engine(
        settings.PRODUCTS_DATABASE_URL,
        echo=settings.SQL_ECHO,
        pool_size=3,
        max_overflow=4,
        pool_pre_ping=True,
        pool_recycle=300,
    )
    ProductsSessionLocal = sessionmaker(
        autocommit=False, autoflush=False, bind=products_engine
    )


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    except SQLAlchemyError:
        db.rollback()
        raise
    finally:
        db.close()


async def dispatch_committed_events(session: AsyncSession) -> None:
    """Hand the events the request wrote to the outbox to the bus, after the commit.

    ``emit_transactional`` rides the request's transaction. In production the relay
    publishes the committed row, so this is a no-op there; under TESTING the event is
    buffered on the session and only this call dispatches it.

    The work a service deferred with ``after_commit`` runs here too, and what it wrote
    is committed after it.
    """
    from app.core.db_utils import run_after_commit
    from app.core.events import event_bus

    await event_bus.flush_pending(session)
    if await run_after_commit(session):
        await session.commit()


async def get_async_db() -> AsyncGenerator[AsyncSession]:
    """Request-scoped async session that commits when the endpoint returns.

    Inject it as ``Depends(get_async_db, scope='function')``. Without that scope FastAPI
    unwinds the dependency *after* the response is written to the socket, so a client
    that uses an id it was just handed can get a 404: the ``COMMIT`` has not run yet. It
    depends on timing and shows up under load. With the scope a 2xx means the write is
    committed.

    A stream that queries while the response is being written must not use this
    dependency: it borrows a fresh ``AsyncSessionLocal`` per tick, so the pooled
    connection and the transaction do not outlive the query.
    """
    if AsyncSessionLocal is None:
        raise RuntimeError(
            'Async engine not initialized. Call init_async_engine() first.'
        )
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
            await dispatch_committed_events(session)
        except SQLAlchemyError:
            await session.rollback()
            raise
