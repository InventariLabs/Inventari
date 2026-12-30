"""Cases that try an id of a request body with another organization's record.

A :class:`Case` is one request that organization A may make, written with A's own
records; :class:`R` marks each id the body carries. The runner sends it as
written, then once per marked field with organization B's record there and once
with an id nobody has. Every one of those requests is rolled back.

Core's cases are in ``_foreign_ids_core.py``, a module's in
``app/modules/<module>/tests/foreign_ids.py``: a list named ``CASES``, and a
:func:`record` factory for each kind of record only that module has.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from unittest.mock import patch

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ModuleModelBase
from app.database import Base, dispatch_committed_events, get_async_db
from app.main import app

#: How each kind of record is made for one organization; returns its id (or the
#: token or code a request names it by).
_MADE_ANEW = re.compile(
    r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    r'|\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|\+\d\d:\d\d)?'
)

FACTORIES: dict[str, Callable[[Org], Awaitable[Any]]] = {}


def record(kind: str):
    """Register how an organization gets its record of *kind*."""

    def register(factory):
        assert kind not in FACTORIES, f'two factories for {kind!r}'
        FACTORIES[kind] = factory
        return factory

    return register


@dataclass(frozen=True)
class R:
    """In a body: the id of the organization's record of this kind, to be tried."""

    kind: str


@dataclass(frozen=True)
class Own:
    """In a body: the organization's own value, not an id under test."""

    kind: str


@dataclass(frozen=True)
class Day:
    """In a body: the date ``ahead`` days from today."""

    ahead: int = 0


@dataclass(frozen=True)
class Moment:
    """In a body: the moment ``ahead`` days from now."""

    ahead: int


@dataclass(frozen=True)
class Text:
    """In a body: a string that carries ids, as ``<plan id>:<asset id>`` does.

    ``template`` names each id ``{like_this}``; ``ids`` says what each one is.
    """

    template: str
    ids: dict[str, R | Own]


@dataclass(frozen=True)
class Case:
    """A request organization A may make with its own records.

    ``route`` is the method and path as the application serves them, ``at`` names
    the record of each path parameter, ``headers`` the record of each header.
    ``quiet`` says why an id nobody has is answered with a success status here
    (a preview that finds nothing, a batch that reports refusals in its body):
    the foreign id must still be answered as the unknown one, and neither may
    store anything. ``patches`` replaces, while the request runs, what would
    leave the process. ``journals`` names the tables the route writes a line in
    even when it refuses; the line must not carry the refused id.
    """

    route: str
    body: Any = None
    at: dict[str, str] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    query: dict[str, str] = field(default_factory=dict)
    #: The body is sent as form fields.
    form: bool = False
    #: The route takes one value as the whole body: the only one in ``body``.
    bare: bool = False
    #: Uploaded files: name to (filename, content, content type).
    files: dict[str, tuple[str, bytes, str]] | None = None
    quiet: str = ''
    patches: dict[str, Any] = field(default_factory=dict)
    journals: tuple[str, ...] = ()

    def fields(self) -> dict[str, set[str]]:
        """The marked fields of the body, each with the kinds it names."""
        found: dict[str, set[str]] = {}
        for path, mark in _marks(self.body):
            if isinstance(mark, R):
                found.setdefault(path, set()).add(mark.kind)
        return found


def _marks(value: Any, path: str = '') -> Iterator[tuple[str, R | Own]]:
    if isinstance(value, R | Own):
        yield path, value
    elif isinstance(value, Text):
        yield from _marks(value.ids, path)
    elif isinstance(value, dict):
        for key, inner in value.items():
            yield from _marks(inner, f'{path}.{key}' if path else key)
    elif isinstance(value, list):
        for inner in value:
            yield from _marks(inner, path)


def _fill(
    value: Any, pick: Callable[[str, R | Own | Day | Moment], Any], path: str = ''
) -> Any:
    if isinstance(value, R | Own | Day | Moment):
        return pick(path, value)
    if isinstance(value, Text):
        return value.template.format(**_fill(value.ids, pick, path))
    if isinstance(value, dict):
        return {
            key: _fill(inner, pick, f'{path}.{key}' if path else key)
            for key, inner in value.items()
        }
    if isinstance(value, list):
        return [_fill(inner, pick, path) for inner in value]
    return value


class Org:
    """One of the two organizations, and the records it has been given so far."""

    def __init__(
        self,
        world: World,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
        headers: dict[str, str],
    ) -> None:
        self.world = world
        self.id = organization_id
        self.user_id = user_id
        self.headers = headers
        self._records: dict[str, Any] = {}

    def day(self, ahead: int = 0) -> str:
        return (self.world.now + timedelta(days=ahead)).date().isoformat()

    def moment(self, ahead: int) -> str:
        return (self.world.now + timedelta(days=ahead)).isoformat()

    async def get(self, kind: str) -> Any:
        if kind not in self._records:
            made = await FACTORIES[kind](self)
            self._records[kind] = str(made) if isinstance(made, uuid.UUID) else made
            self.world.records_changed()
        return self._records[kind]

    async def call(self, method: str, url: str, **kwargs: Any) -> Any:
        """A request of this organization's that stays, to set a record up."""
        kwargs.setdefault('headers', self.headers)
        answer = await self.world.client.request(method, url, **kwargs)
        assert answer.is_success, f'{method} {url}: {answer.status_code} {answer.text}'
        return answer.json() if answer.content else None

    async def post(self, url: str, json: Any = None, **kwargs: Any) -> Any:
        return await self.call('POST', url, json=json, **kwargs)

    @asynccontextmanager
    async def db(self):
        """A session that commits, for a record no endpoint makes."""
        async with self.world.sessions() as session:
            yield session
            await session.commit()

    async def add(self, row: Any) -> Any:
        async with self.db() as session:
            session.add(row)
        return row


@dataclass
class Answer:
    status: int
    body: str
    #: The tables the request left different.
    stored: list[str]

    def said(self, sent: str) -> tuple[int, str]:
        """The status and body with the id that was sent taken out.

        A success also carries what the request has just made, different at
        every send, so those ids and moments are taken out too.
        """
        body = self.body.replace(sent, '<id>')
        if self.status < 300:
            body = _MADE_ANEW.sub('<new>', body)
        return self.status, body


class World:
    """The application's requests, run so that they stay or are rolled back."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        engine: Any,
        sessions: Any,
        now: datetime,
    ) -> None:
        #: The test's held clock: what every date in a case counts from.
        self.now = now
        self.client = client
        self.engine = engine
        self.sessions = sessions
        self._probe: AsyncSession | None = None
        #: The tables as every probe finds them: each one is rolled back, so
        #: they are read once until another record is made.
        self._before: dict[str, tuple[int, int]] | None = None
        self._tables = sorted({*Base.metadata.tables, *ModuleModelBase.metadata.tables})

    async def _session(self):
        if self._probe is not None:
            session = self._probe
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise
            return
        async with self.sessions() as session:
            try:
                yield session
                await session.commit()
                await dispatch_committed_events(session)
            except Exception:
                await session.rollback()
                raise

    @asynccontextmanager
    async def serving(self):
        app.dependency_overrides[get_async_db] = self._session
        try:
            async with self.engine.connect() as connection:
                # Without the counts a write would go unseen.
                assert await connection.scalar(text('SHOW track_counts')) == 'on'
                await connection.rollback()
                self._connection = connection
                yield self
        finally:
            app.dependency_overrides.pop(get_async_db, None)

    def records_changed(self) -> None:
        self._before = None

    async def _rows(self, tables: list[str]) -> dict[str, tuple[int, int]]:
        """Each table's row count and a digest of what its rows say."""
        if not tables:
            return {}
        found = await self._connection.execute(
            text(
                ' UNION ALL '.join(
                    f"SELECT '{name}', count(*), "
                    f'coalesce(sum(hashtextextended(t::text, 0)), 0) FROM {name} t'
                    for name in tables
                )
            )
        )
        return {name: (count, digest) for name, count, digest in found}

    async def _written_to(self) -> list[str]:
        """The tables the open transaction may have changed: reading only these
        is much quicker than reading all of them after every request."""
        found = await self._connection.scalars(
            text(
                'SELECT relname FROM pg_stat_xact_user_tables '
                'WHERE n_tup_ins + n_tup_upd + n_tup_del > 0'
            )
        )
        return sorted(set(found) & set(self._tables))

    async def _mentions(self, tables: tuple[str, ...], value: str) -> dict[str, int]:
        return {
            name: await self._connection.scalar(
                text(
                    f'SELECT count(*) FROM {name} t WHERE strpos(t::text, :value) > 0'
                ),
                {'value': value},
            )
            for name in tables
        }

    async def probe(
        self,
        method: str,
        url: str,
        *,
        sent: str = '',
        journals: tuple[str, ...] = (),
        **kwargs: Any,
    ) -> Answer:
        """Send a request, note what it stored, and take all of it back."""
        transaction = await self._connection.begin()
        try:
            before = self._before = self._before or await self._rows(self._tables)
            mentioned = await self._mentions(journals, sent)
            self._probe = AsyncSession(
                bind=self._connection,
                expire_on_commit=False,
                join_transaction_mode='create_savepoint',
            )
            try:
                answer = await self.client.request(method, url, **kwargs)
            finally:
                await self._probe.close()
                self._probe = None
            after = await self._rows(await self._written_to())
            quoted = await self._mentions(journals, sent)
        finally:
            await transaction.rollback()
        return Answer(
            answer.status_code,
            _without_request_id(answer),
            sorted(
                name
                for name in after
                if after[name] != before[name]
                and (name not in journals or quoted[name] > mentioned[name])
            ),
        )


def _without_request_id(answer: httpx.Response) -> str:
    try:
        body = answer.json()
    except ValueError:
        return answer.text
    if isinstance(body, dict):
        body.pop('request_id', None)
    return json.dumps(body, sort_keys=True)


def _request(case: Case, values: dict[str, Any], swap: dict[str, str], org: Org):
    """The method, URL and keyword arguments of *case*, ``swap`` put in its fields."""
    method, template = case.route.split(' ', 1)
    url = re.sub(
        r'\{(\w+)(?::\w+)?\}',
        lambda found: str(values[case.at[found[1]]]),
        template,
    )

    def pick(path: str, mark: R | Own | Day | Moment) -> Any:
        if isinstance(mark, Day):
            return org.day(mark.ahead)
        if isinstance(mark, Moment):
            return org.moment(mark.ahead)
        if isinstance(mark, R) and path in swap:
            return swap[path]
        return values[mark.kind]

    kwargs: dict[str, Any] = {
        'headers': {
            **org.headers,
            **{name: str(values[kind]) for name, kind in case.headers.items()},
        }
    }
    if case.query:
        kwargs['params'] = {name: values[kind] for name, kind in case.query.items()}
    body = _fill(case.body, pick)
    if case.files is not None or case.form:
        kwargs['data'] = body or {}
        if case.files is not None:
            kwargs['files'] = case.files
    elif body is not None:
        kwargs['json'] = next(iter(body.values())) if case.bare else body
    return method, url, kwargs


@contextmanager
def _patched(patches: dict[str, Any]):
    started = [patch(target, new) for target, new in patches.items()]
    for each in started:
        each.start()
    try:
        yield
    finally:
        for each in reversed(started):
            each.stop()


async def tried(case: Case, ours: Org, theirs: Org) -> list[str]:
    """What is wrong with how *case*'s route treats ids that are not its own."""
    kinds = {mark.kind for _, mark in _marks(case.body)}
    kinds |= {*case.at.values(), *case.headers.values(), *case.query.values()}
    values = {kind: await ours.get(kind) for kind in sorted(kinds)}
    fields = case.fields()
    foreign = {
        path: str(await theirs.get(next(iter(sorted(found)))))
        for path, found in fields.items()
    }

    async def answer(swap: dict[str, str]) -> Answer:
        method, url, kwargs = _request(case, values, swap, ours)
        with _patched(case.patches):
            return await ours.world.probe(
                method,
                url,
                sent=next(iter(swap.values()), ''),
                journals=case.journals if swap else (),
                **kwargs,
            )

    accepted = await answer({})
    # 207 is a batch refused whole.
    if accepted.status >= 300 or accepted.status == 207:
        return [
            f"{case.route}: refused with the organization's own records, so it "
            f'proves nothing: {accepted.status} {accepted.body}'
        ]

    wrong = []
    for path, their_id in foreign.items():
        unknown_id = str(uuid.uuid4())
        answers = {}
        for sent in (their_id, unknown_id):
            answers[sent] = await answer({path: sent})
        theirs_said = answers[their_id].said(their_id)
        unknown_said = answers[unknown_id].said(unknown_id)
        status = answers[their_id].status
        problems = []
        if theirs_said != unknown_said:
            problems.append(
                f"another organization's id is answered {theirs_said}, "
                f'an unknown one {unknown_said}'
            )
        elif status >= 500:
            problems.append(f'a server error, not a refusal: {theirs_said}')
        elif status < 300 and not case.quiet:
            problems.append(f'accepted: {theirs_said}')
        if stored := answers[their_id].stored or answers[unknown_id].stored:
            problems.append(f'something was stored, in {", ".join(stored)}')
        if case.quiet and status < 300:
            own_said = accepted.said(str(values[next(iter(fields[path]))]))
            if (own_said, accepted.stored) == (
                unknown_said,
                answers[unknown_id].stored,
            ):
                problems.append(
                    'the answer does not change with the id, so the case shows '
                    'nothing: give the own record something to answer with, or '
                    'list the field in NO_CASE'
                )
        wrong.extend(f'{case.route} [{path}]: {problem}' for problem in problems)
    return wrong
