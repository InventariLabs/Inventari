"""The copy of all an organization has: what is in it, what never is, and who
may ask for it."""

from __future__ import annotations

import asyncio
import io
import json
import uuid
import zipfile
from datetime import UTC, datetime, timedelta

import pytest
import time_machine
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.file_storage.service import FileStorageService
from app.core.testing import auth_headers_for
from app.models.ai_connection import AiConnection
from app.models.audit_log import AuditAction, AuditLog, AuditTargetType
from app.models.item import Item
from app.models.item_attachment import ItemAttachment
from app.models.notification import Notification
from app.models.organization import Organization, OrganizationInvitation
from app.models.organization_export_job import OrganizationExportJob
from app.models.role import Role, UserRole
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.api_keys.models import ApiKey
from app.modules.webhooks.models import WebhookEndpoint
from app.services import table_retention
from app.services.organization_export import _job as export_jobs
from app.services.organization_export._scope import plan_export
from app.services.token_service import create_refresh_token

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

URL = '/api/v1/organizations/data-export'


def _store(path: str, content: bytes) -> None:
    asyncio.run(FileStorageService().save(path, io.BytesIO(content)))


def _stored(path: str) -> bool:
    return asyncio.run(FileStorageService().exists(path))


@pytest.fixture
def run_job(monkeypatch: pytest.MonkeyPatch, async_engine_fixture):
    """Hold back the background task and run it when the test says."""
    spawned: list[tuple[uuid.UUID, str]] = []
    monkeypatch.setattr(
        export_jobs,
        'spawn',
        lambda job_id, factory, lang: spawned.append((job_id, lang)),
    )

    def run() -> None:
        sessions = async_sessionmaker(
            async_engine_fixture, class_=AsyncSession, expire_on_commit=False
        )
        for job_id, lang in spawned:
            asyncio.run(export_jobs.run_job_async(job_id, sessions, lang))
        spawned.clear()

    return run


def _make_copy(client: TestClient, headers: dict, run_job) -> zipfile.ZipFile:
    asked = client.post(URL, headers=headers)
    assert asked.status_code == 202, asked.text
    run_job()
    answer = client.get(f'{URL}/{asked.json()["id"]}/file', headers=headers)
    assert answer.status_code == 200, answer.text
    return zipfile.ZipFile(io.BytesIO(answer.content))


def _rows(archive: zipfile.ZipFile, table: str) -> list[dict]:
    lines = archive.read(f'data/{table}.jsonl').decode().splitlines()
    return [json.loads(line) for line in lines]


def _everything(archive: zipfile.ZipFile) -> str:
    return '\n'.join(
        f'{name}\n{archive.read(name).decode(errors="replace")}'
        for name in archive.namelist()
    )


def _furnish(db: Session, user: User, mark: str) -> list[uuid.UUID]:
    """Records of the user's organization, several in tables that do not name it
    themselves, and two uploaded files. Returns their ids."""
    organization_id = user.organization_id
    location = StorageLocation(
        organization_id=organization_id, created_by=user.id, name=f'{mark} shelf'
    )
    db.add(location)
    db.flush()
    item = Item(
        organization_id=organization_id,
        storage_location_id=location.id,
        name=f'{mark} flour',
        quantity=3,
    )
    db.add(item)
    db.flush()
    attachment = ItemAttachment(
        item_id=item.id,
        file_path=f'{organization_id}/attachments/{mark}.txt',
        file_name=f'{mark}.txt',
        file_type='text/plain',
        file_size=len(mark),
    )
    role = Role(organization_id=organization_id, name=f'{mark} role', permissions=[])
    notification = Notification(user_id=user.id, title=f'{mark} note', content='x')
    db.add_all([attachment, role, notification])
    db.flush()
    db.add(UserRole(user_id=user.id, role_id=role.id))
    db.commit()
    _store(attachment.file_path, mark.encode())
    _store(f'{organization_id}/items/{mark}.webp', mark.encode())
    return [location.id, item.id, attachment.id, role.id, notification.id]


@pytest.fixture
def stranger(db_session: Session) -> User:
    """The administrator of a second organization."""
    organization = Organization(name='Stranger Organization')
    db_session.add(organization)
    db_session.flush()
    user = User(
        email='stranger@example.com',
        hashed_password='not-a-real-hash',
        full_name='Stranger',
        organization_id=organization.id,
        role='admin',
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    return user


class TestWhatTheCopyHolds:
    def test_it_holds_the_organizations_records_and_files_and_nothing_of_another(
        self,
        client: TestClient,
        db_session: Session,
        test_user: User,
        auth_headers: dict,
        stranger: User,
        run_job,
    ) -> None:
        mine = _furnish(db_session, test_user, 'ours')
        theirs = _furnish(db_session, stranger, 'foreign')

        archive = _make_copy(client, auth_headers, run_job)

        for table in ('items', 'item_attachments', 'roles', 'notifications'):
            assert len(_rows(archive, table)) == 1, table
        assert [row['user_id'] for row in _rows(archive, 'user_roles')] == [
            str(test_user.id)
        ]
        assert [row['name'] for row in _rows(archive, 'items')] == ['ours flour']
        assert archive.read('files/attachments/ours.txt') == b'ours'
        assert archive.read('files/items/ours.webp') == b'ours'
        everything = _everything(archive)
        for record_id in mine:
            assert str(record_id) in everything
        for record_id in [*theirs, stranger.id, stranger.organization_id]:
            assert str(record_id) not in everything
        for word in ('foreign', 'Stranger', 'stranger@'):
            assert word not in everything
        readme = archive.read('README.md').decode()
        assert '`data/items.jsonl`: 1' in readme
        assert 'omitted' not in readme and '`hashed_password`' in readme

    def test_no_password_token_key_or_stored_secret_is_in_it(
        self,
        client: TestClient,
        db_session: Session,
        test_user: User,
        test_household: Organization,
        auth_headers: dict,
        run_job,
    ) -> None:
        sealed = 'enc:' + 'S' * 60
        test_household.settings = {
            'smtp': {'host': 'mail.example.com', 'password': 'PLAIN-SMTP'},
            'llm': {'api_key': sealed},
            'note': 'enc: a sentence that only looks sealed',
        }
        db_session.add_all(
            [
                AiConnection(
                    organization_id=test_household.id,
                    name='the assistant',
                    provider='openai',
                    api_key_enc='SECRET-AI-KEY',
                ),
                ApiKey(
                    organization_id=test_household.id,
                    user_id=test_user.id,
                    name='the till',
                    key_prefix='PREFIXXX',
                    hashed_key='SECRET-KEY-HASH',
                    permissions=[],
                ),
                OrganizationInvitation(
                    organization_id=test_household.id,
                    created_by=test_user.id,
                    code='INVITE123',
                    expires_at=datetime.now(UTC) + timedelta(days=1),
                ),
                WebhookEndpoint(
                    organization_id=test_household.id,
                    name='the hook',
                    url='https://example.com/hook',
                    secret='SECRET-HOOK',
                    event_types=[],
                ),
                AuditLog(
                    organization_id=test_household.id,
                    user_id=test_user.id,
                    action=AuditAction.UPDATE,
                    target_type=AuditTargetType.ORGANIZATION,
                    target_id=test_household.id,
                    snapshot={'after': {'client_secret': 'SECRET-IN-HISTORY'}},
                    meta_data={'seen': [sealed], 'amount': 12.5},
                ),
            ]
        )
        db_session.commit()

        archive = _make_copy(client, auth_headers, run_job)

        everything = _everything(archive)
        for secret in (
            test_user.hashed_password,
            'PLAIN-SMTP',
            sealed,
            'SECRET-AI-KEY',
            'SECRET-KEY-HASH',
            'PREFIXXX',
            'INVITE123',
            'SECRET-HOOK',
            'SECRET-IN-HISTORY',
        ):
            assert secret not in everything, secret
        [organization] = _rows(archive, 'organizations')
        assert organization['settings'] == {
            'smtp': {'host': 'mail.example.com', 'password': None},
            'llm': {'api_key': None},
            'note': 'enc: a sentence that only looks sealed',
        }
        [connection] = _rows(archive, 'ai_connections')
        assert connection['name'] == 'the assistant'
        assert 'api_key_enc' not in connection
        assert [row['name'] for row in _rows(archive, 'api_keys')] == ['the till']
        [entry] = [
            row
            for row in _rows(archive, 'audit_log')
            if row['target_type'] == 'organization'
        ]
        assert entry['meta_data'] == {'seen': [None], 'amount': 12.5}
        readme = archive.read('README.md').decode()
        for column in ('api_key_enc', 'hashed_key', 'code', 'secret'):
            assert f'`{column}`' in readme


class TestNoTableIsForgotten:
    def test_every_table_is_exported_or_named_as_left_out(
        self, db_session: Session
    ) -> None:
        plan = plan_export(db_session.connection())

        unreached = [
            table for table, reason in plan.left_out.items() if reason == 'unlinked'
        ]
        assert unreached == [], (
            f"{unreached} would be missing from an organization's data export: "
            'give the table an organization_id or a NOT NULL foreign key to a '
            'table that has one, or name it in LEFT_OUT with the reason the '
            'README gives.'
        )

    def test_a_new_table_is_found_without_being_declared(self, engine) -> None:
        with engine.connect() as connection:
            transaction = connection.begin()
            for statement in (
                'CREATE TABLE new_owned (id int, organization_id uuid, '
                'access_token text)',
                'CREATE TABLE new_child (id int, '
                'item_id uuid NOT NULL REFERENCES items (id))',
                'CREATE TABLE new_stray (id int, item_id uuid REFERENCES items (id))',
            ):
                connection.execute(text(statement))
            plan = plan_export(connection)
            transaction.rollback()

        exported = {table.name: table for table in plan.tables}
        assert exported['new_owned'].omitted == ('access_token',)
        assert 'new_child' in exported
        assert plan.left_out['new_stray'] == 'unlinked'


class TestAskingAndDownloading:
    def test_only_an_administrator_may(
        self,
        client: TestClient,
        auth_headers: dict,
        auth_headers_user2: dict,
        run_job,
    ) -> None:
        job_id = client.post(URL, headers=auth_headers).json()['id']
        run_job()

        assert client.post(URL, headers=auth_headers_user2).status_code == 403
        assert client.get(URL, headers=auth_headers_user2).status_code == 403
        download = f'{URL}/{job_id}/file'
        assert client.get(download, headers=auth_headers_user2).status_code == 403
        assert client.get(download).status_code == 401

    def test_another_organizations_administrator_sees_nothing(
        self,
        client: TestClient,
        auth_headers: dict,
        stranger: User,
        run_job,
    ) -> None:
        job_id = client.post(URL, headers=auth_headers).json()['id']
        run_job()
        theirs = auth_headers_for(stranger)

        assert client.get(URL, headers=theirs).json() is None
        assert client.get(f'{URL}/{job_id}/file', headers=theirs).status_code == 404

    def test_the_link_works_with_the_session_cookie_and_both_acts_are_logged(
        self,
        client: TestClient,
        db_session: Session,
        test_user: User,
        auth_headers: dict,
        frozen_clock: time_machine.Traveller,
        run_job,
    ) -> None:
        job_id = client.post(URL, headers=auth_headers).json()['id']
        # Asking again while it is being made answers with the same copy.
        assert client.post(URL, headers=auth_headers).json()['id'] == job_id
        assert client.get(URL, headers=auth_headers).json()['status'] == 'running'
        run_job()

        ready = client.get(URL, headers=auth_headers).json()
        assert (ready['status'], ready['processed']) == ('done', ready['total'])
        assert ready['total'] > 0
        client.cookies.set(
            'refresh_token',
            create_refresh_token({'sub': str(test_user.id), 'sid': 'download'}),
        )
        frozen_clock.shift(timedelta(seconds=1))
        answer = client.get(f'{URL}/{job_id}/file')

        assert answer.status_code == 200, answer.text
        assert answer.headers['content-type'] == 'application/zip'
        assert answer.headers['content-disposition'].startswith('attachment')
        assert len(answer.content) == ready['size_bytes']
        acts = db_session.scalars(
            select(AuditLog.action)
            .where(AuditLog.target_type == AuditTargetType.DATA_EXPORT)
            .order_by(AuditLog.created_at)
        ).all()
        assert acts == ['CREATE', 'DOWNLOAD']

    def test_the_download_expires_and_its_archive_is_deleted(
        self,
        client: TestClient,
        db_session: Session,
        auth_headers: dict,
        async_engine_fixture,
        run_job,
    ) -> None:
        job_id = client.post(URL, headers=auth_headers).json()['id']
        run_job()
        job = db_session.get(OrganizationExportJob, uuid.UUID(job_id))
        db_session.refresh(job)
        stored_at = job.file_path
        assert _stored(stored_at)
        job.created_at = datetime.now(UTC) - export_jobs.KEEP_FOR - timedelta(hours=1)
        db_session.commit()

        assert client.get(URL, headers=auth_headers).json() is None
        download = client.get(f'{URL}/{job_id}/file', headers=auth_headers)
        assert download.status_code == 404

        async def purge() -> None:
            async with AsyncSession(async_engine_fixture) as db:
                await table_retention.purge_old_organization_exports(db)

        asyncio.run(purge())
        assert not _stored(stored_at)
        db_session.expire_all()
        assert db_session.scalars(select(OrganizationExportJob)).all() == []

    def test_a_newer_copy_replaces_the_older_one(
        self,
        client: TestClient,
        db_session: Session,
        test_household: Organization,
        auth_headers: dict,
        run_job,
    ) -> None:
        first = client.post(URL, headers=auth_headers).json()['id']
        run_job()
        second = client.post(URL, headers=auth_headers).json()['id']
        run_job()

        folder = f'{test_household.id}/data-exports/'
        assert asyncio.run(FileStorageService().list_files(folder)) == [
            f'{folder}{second}.zip'
        ]
        kept = db_session.scalars(select(OrganizationExportJob.id)).all()
        assert [str(job_id) for job_id in kept] == [second] != [first]

    def test_a_job_lost_with_its_worker_reads_as_failed(
        self,
        client: TestClient,
        db_session: Session,
        auth_headers: dict,
        run_job,
    ) -> None:
        job_id = client.post(URL, headers=auth_headers).json()['id']
        job = db_session.get(OrganizationExportJob, uuid.UUID(job_id))
        db_session.refresh(job)
        job.updated_at = datetime.now(UTC) - export_jobs.STALE_AFTER * 2
        db_session.commit()

        lost = client.get(URL, headers=auth_headers).json()

        assert lost['status'] == 'failed'
        assert lost['error'].startswith('Making the copy was interrupted')
        assert client.post(URL, headers=auth_headers).json()['id'] != job_id

    def test_a_copy_that_cannot_be_made_says_so_and_leaves_no_file(
        self,
        client: TestClient,
        test_household: Organization,
        auth_headers: dict,
        monkeypatch: pytest.MonkeyPatch,
        run_job,
    ) -> None:
        async def fail(*args: object) -> None:
            raise OSError('disk full')

        monkeypatch.setattr(export_jobs, 'write_archive', fail)
        client.post(URL, headers=auth_headers)
        run_job()

        failed = client.get(URL, headers=auth_headers).json()

        assert failed['status'] == 'failed'
        assert failed['error'].startswith('The copy could not be made')
        assert 'disk full' not in failed['error']
        folder = f'{test_household.id}/data-exports/'
        assert asyncio.run(FileStorageService().list_files(folder)) == []
