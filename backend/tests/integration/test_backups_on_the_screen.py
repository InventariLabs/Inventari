"""The Backups screen: what the superuser sees, orders and is warned about.

The backup service is played by files in its status folder, in the format
``docker/backup/backup.sh`` writes (pinned there by
``tests/unit/test_prod_backups_are_a_choice.py``).
"""

import os
import re
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app._lifespan import _register_background_jobs
from app.config import settings
from app.core.testing import ModuleTestHelper, auth_headers_for
from app.models.notification import Notification
from app.services import backup_service

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]

_URL = '/api/v1/admin/backups'
_ORDER = f'{_URL}/order'


class _Service:
    """What the backup service leaves for the application to read."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.order = folder / 'requests' / 'now'
        self.order.parent.mkdir()
        self._lines: list[str] = []
        self.touch('alive')

    def touch(self, name: str, ago: timedelta = timedelta()) -> None:
        path = self.folder / name
        path.touch()
        at = (datetime.now(UTC) - ago).timestamp()
        os.utime(path, (at, at))

    def has(
        self,
        folder: str,
        period: str,
        at: datetime,
        *,
        record: str = '',
        files: bool = True,
        ending: str = '',
    ) -> None:
        epoch = int(at.timestamp())
        kept = [('shop', 'sql', 5000)] + ([('uploads', 'tar', 700)] if files else [])
        for name, kind, size in kept:
            path = f'/backups/{folder}/{name}-{period}.{kind}.gz{ending}'
            self.says(f'file\t{folder}\t{size}\t{epoch}\t{path}')
        if record:
            self.says(
                f'contents\t{folder}\tcontents-{period}.txt\ttaken_at={epoch} {record}'
            )

    def says(self, line: str) -> None:
        self._lines.append(line)
        (self.folder / 'catalogue').write_text('\n'.join(self._lines) + '\n')

    def failed(self, part: str, since: datetime) -> None:
        (self.folder / 'failed').write_text(f'{part}\t{int(since.timestamp())}\n')


@pytest.fixture
def service(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> _Service:
    monkeypatch.setattr(settings, 'BACKUP_STATUS_DIR', str(tmp_path))
    return _Service(tmp_path)


@pytest.fixture
async def superuser(real_async_db_session, async_test_household):
    user = await ModuleTestHelper.create_user_async(
        real_async_db_session,
        async_test_household,
        email=f'super_{uuid.uuid4().hex[:8]}@example.com',
    )
    user.is_superuser = True
    await real_async_db_session.commit()
    return user


def _now() -> datetime:
    return datetime.now(UTC).replace(microsecond=0)


class TestTheList:
    async def test_one_run_kept_three_ways_is_one_backup(
        self, real_async_client, superuser, service
    ):
        newest, older = _now() - timedelta(hours=2), _now() - timedelta(hours=26)
        holds = 'people=2 products=30 stock_records=400 files=5'
        service.has('monthly', '202612', newest, record=holds)
        service.has('daily', '20261228', newest, record=holds)
        service.has('weekly', '202653', newest, record=holds)
        # Made before backups carried a record of what they hold.
        service.has('daily', '20261227', older, files=False)

        answer = await real_async_client.get(_URL, headers=auth_headers_for(superuser))

        assert answer.status_code == 200
        body = answer.json()
        assert body['is_set_up'] and body['is_responding']
        assert not body['is_stopped'] and body['failure'] is None
        first, second = body['backups']
        assert datetime.fromisoformat(first.pop('taken_at')) == newest
        assert first == {
            'kept_as': ['daily', 'weekly', 'monthly'],
            'database_bytes': 5000,
            'files_bytes': 700,
            'files': 5,
            'people': 2,
            'products': 30,
            'stock_records': 400,
        }
        assert datetime.fromisoformat(second['taken_at']) == older
        assert second['kept_as'] == ['daily']
        assert second['files_bytes'] is None
        assert second['products'] is None

    async def test_the_newer_of_a_plain_and_an_encrypted_copy_counts(self, service):
        plain, encrypted = _now() - timedelta(hours=5), _now() - timedelta(hours=1)
        service.has('daily', '20261228', encrypted, ending='.age')
        service.has('daily', '20261228', plain)
        service.says('encrypted')
        service.says('verified\t2026-12-20T10:00:00Z')

        state = await backup_service.read_async()

        assert [run.taken_at for run in state.backups] == [encrypted]
        assert state.is_encrypted
        assert state.restore_checked_at == datetime(2026, 12, 20, 10, tzinfo=UTC)

    async def test_without_a_backup_service_the_screen_says_so(
        self, real_async_client, superuser, monkeypatch
    ):
        monkeypatch.setattr(settings, 'BACKUP_STATUS_DIR', None)
        headers = auth_headers_for(superuser)

        seen = await real_async_client.get(_URL, headers=headers)
        ordered = await real_async_client.post(_ORDER, headers=headers)

        assert seen.json()['is_set_up'] is False
        assert ordered.status_code == 409

    @pytest.mark.parametrize(('method', 'url'), [('GET', _URL), ('POST', _ORDER)])
    async def test_an_organization_admin_is_refused(
        self,
        real_async_client,
        real_async_db_session,
        async_test_user,
        service,
        method,
        url,
    ):
        await real_async_db_session.commit()
        assert not async_test_user.is_superuser

        answer = await real_async_client.request(
            method, url, headers=auth_headers_for(async_test_user)
        )

        assert answer.status_code == 403
        assert not service.order.exists()


class TestTheOrder:
    async def test_it_is_left_for_the_service_once(
        self, real_async_client, superuser, service
    ):
        headers = auth_headers_for(superuser)

        first = await real_async_client.post(_ORDER, headers=headers)
        second = await real_async_client.post(_ORDER, headers=headers)

        assert first.status_code == 202
        assert first.json()['is_ordered'] is True
        assert service.order.exists()
        assert second.status_code == 409

    async def test_a_running_backup_is_not_ordered_again(
        self, real_async_client, superuser, service
    ):
        service.touch('running')

        answer = await real_async_client.post(
            _ORDER, headers=auth_headers_for(superuser)
        )

        assert answer.status_code == 409
        assert not service.order.exists()

    async def test_a_silent_service_takes_no_order(
        self, real_async_client, superuser, service
    ):
        service.touch('running')
        service.touch('alive', ago=timedelta(minutes=5))

        answer = await real_async_client.post(
            _ORDER, headers=auth_headers_for(superuser)
        )

        assert answer.status_code == 409
        assert not service.order.exists()
        # The mark of a run the service died in is not a run.
        assert not (await backup_service.read_async()).is_running


class TestTheWarning:
    @staticmethod
    async def _check(db, now: datetime) -> list[Notification]:
        """One hourly check at *now*; the warnings it wrote, as if at that time."""
        state = await backup_service.read_async()
        written = await backup_service.warn_async(db, state, now)
        for warning in written:
            warning.created_at = now
            warning.is_read = True
        await db.flush()
        return written

    async def test_it_comes_once_a_week_while_backups_are_stopped(
        self, real_async_db_session, superuser, service
    ):
        service.has('daily', '20261226', _now() - timedelta(hours=27))
        db, now = real_async_db_session, _now()

        (warning,) = await self._check(db, now)
        assert warning.user_id == superuser.id
        assert warning.link == '/settings/backups'
        assert await self._check(db, now + timedelta(days=6)) == []
        assert len(await self._check(db, now + timedelta(days=8))) == 1

    async def test_a_day_with_its_margin_is_not_a_stop(
        self, real_async_db_session, superuser, service
    ):
        service.has('daily', '20261227', _now() - timedelta(hours=25))

        assert await self._check(real_async_db_session, _now()) == []

    async def test_a_new_installation_gets_a_day_before_the_first_backup(
        self, real_async_db_session, superuser, service
    ):
        assert await self._check(real_async_db_session, _now()) == []

        service.touch('.', ago=timedelta(hours=27))

        assert len(await self._check(real_async_db_session, _now())) == 1

    @pytest.mark.parametrize('part', ['database', 'files'])
    async def test_a_failure_that_comes_back_is_told_again(
        self, real_async_db_session, superuser, service, part
    ):
        db, now = real_async_db_session, _now()
        # Files alone can fail while the database goes on being copied.
        service.has('daily', '20261228', now)
        service.failed(part, since=now - timedelta(minutes=5))

        (first,) = await self._check(db, now)
        assert (first.meta_data or {})['problem'] == f'backup_{part}_failed'
        assert await self._check(db, now + timedelta(hours=1)) == []

        service.failed(part, since=now + timedelta(hours=2))
        assert len(await self._check(db, now + timedelta(hours=3))) == 1

    async def test_the_hourly_job_tells_superusers_only(
        self, real_async_db_session, superuser, async_test_user, service, monkeypatch
    ):
        monkeypatch.setattr(
            'app.core.db_facade.AsyncSessionLocal',
            async_sessionmaker(
                bind=real_async_db_session.bind,
                class_=AsyncSession,
                expire_on_commit=False,
                join_transaction_mode='create_savepoint',
            ),
        )
        service.failed('database', since=_now())

        await backup_service.run_backup_check_once()

        told = await real_async_db_session.scalars(
            select(Notification.user_id).where(
                Notification.meta_data['type'].as_string() == 'backup_problem'
            )
        )
        people = set(told)
        assert superuser.id in people
        assert async_test_user.id not in people


async def test_the_script_counts_tables_that_exist(real_async_db_session):
    """The script's query runs against this schema; a renamed table shows here."""
    root = os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
    script = (Path(root) / 'docker' / 'backup' / 'backup.sh').read_text()
    query = re.search(r'"\s*(SELECT \'people=.*?)"', script, re.DOTALL)
    assert query

    lines = (await real_async_db_session.scalars(text(query[1]))).all()

    assert [line.partition('=')[0] for line in lines] == [
        'people',
        'products',
        'stock_records',
    ]


async def test_the_check_runs_every_hour_with_or_without_redis():
    scheduler, bus = MagicMock(_redis=None), MagicMock(redis=None)

    _register_background_jobs(scheduler, bus)

    registered = {
        call.kwargs['name']: call.kwargs for call in scheduler.register.mock_calls
    }
    check = registered['backup_check']
    assert check['interval'] == timedelta(hours=1)
    assert check['handler'] is backup_service.run_backup_check_once
