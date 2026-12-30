"""Every id a request body can carry is tried with another organization's record.

The database does not refuse a row that points at another organization's
record (ADR-008): the code of each route has to. This file reads the body
fields off the routes the application serves — core's and every module's — and
holds each to two things. A field has a case (see ``_foreign_ids``) or a reason
in ``NO_CASE``, both kept in its owner's file: ``_foreign_ids_core`` or the
module's ``tests/foreign_ids.py``. And with organization A asking, organization
B's record is answered exactly as an id nobody has, and nothing is stored either
way.

A new field fails ``TestEveryIdFieldHasACase``, which names the file to add it
to. An id packed inside a string is not seen in the model: its case is written
by hand, with ``Text``. The older tests of one field or one route stay: they say what each refusal
is, and reach routes this file cannot (ids in the path and the query).
"""

import importlib
import importlib.util
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from functools import cache
from types import ModuleType
from typing import Annotated, get_args, get_origin

import httpx
import pytest
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import database
from app.core.module_registry import module_registry
from app.core.testing import ModuleTestHelper, auth_headers_for
from app.main import app
from tests.integration._foreign_ids import Case, Org, World, tried
from tests.integration._served_routes import served_routes

# Held for the dates the cases send, which count from one moment.
pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

_Fields = dict[tuple[str, str], tuple[str, str]]


def _leaves(annotation) -> Iterator:
    if get_origin(annotation) is Annotated:
        yield from _leaves(get_args(annotation)[0])
    elif get_origin(annotation) is None:
        yield annotation
    else:
        for argument in get_args(annotation):
            yield from _leaves(argument)


def _models(annotation) -> list[type[BaseModel]]:
    return [
        leaf
        for leaf in _leaves(annotation)
        if isinstance(leaf, type) and issubclass(leaf, BaseModel)
    ]


def _names_an_id(name: str, annotation) -> bool:
    leaves = set(_leaves(annotation))
    # A switch can carry no id, however its name ends (``require_partner_tax_id``).
    if leaves - {type(None)} == {bool}:
        return False
    return (
        name in ('id', 'ids') or name.endswith(('_id', '_ids')) or uuid.UUID in leaves
    )


def _ids_in(annotation, name: str, path: str, holder: str, seen: frozenset):
    """(path, model that holds it) of every id at or below one field."""
    if name and _names_an_id(name, annotation):
        yield path, holder
    for model in _models(annotation):
        if model in seen:
            continue
        for field_name, info in model.model_fields.items():
            alias = info.alias or field_name
            yield from _ids_in(
                info.annotation,
                field_name,
                f'{path}.{alias}' if path else alias,
                model.__name__,
                seen | {model},
            )


def _body_params(dependant) -> Iterator:
    yield from dependant.body_params
    for dependency in dependant.dependencies:
        yield from _body_params(dependency)


def _owner(module_path: str) -> str:
    parts = module_path.split('.')
    return parts[2] if parts[:2] == ['app', 'modules'] else 'core'


def body_id_fields(application) -> _Fields:
    """(route, field) of every id in a request body: the model holding it, its owner."""
    found: _Fields = {}
    for served in served_routes(application.routes):
        if served.dependant is None or served.endpoint.__module__.startswith('tests.'):
            continue
        params = list(_body_params(served.dependant))
        for param in params:
            annotation = param.field_info.annotation
            # A lone model is the body itself; anything else sits under its name.
            whole = (
                len(params) == 1
                and _models(annotation)
                and not getattr(param.field_info, 'embed', False)
            )
            name = '' if whole else param.alias
            holder = f'the body of {served.endpoint.__name__}'
            for path, model in _ids_in(annotation, name, name, holder, frozenset()):
                for method in served.methods:
                    found[f'{method} {served.path}', path] = (
                        model,
                        _owner(served.endpoint.__module__),
                    )
    return found


def _case_file(owner: str) -> str:
    if owner == 'core':
        return 'tests.integration._foreign_ids_core'
    return f'app.modules.{owner}.tests.foreign_ids'


@cache
def _files() -> dict[str, ModuleType]:
    """Each owner's file of cases, a module's read from the module itself."""
    owners = ['core', *(m.metadata.name for m in module_registry.get_all())]
    found: dict[str, ModuleType] = {}
    for owner in sorted(set(owners)):
        package = _case_file(owner).rpartition('.')[0]
        if importlib.util.find_spec(package) is None:
            continue
        if importlib.util.find_spec(_case_file(owner)) is not None:
            found[owner] = importlib.import_module(_case_file(owner))
    return found


def _reasons() -> dict[tuple[str, str], str]:
    """The fields that name no organization's record, each with why."""
    return {
        field: reason
        for file in _files().values()
        for field, reason in getattr(file, 'NO_CASE', {}).items()
    }


def uncovered(fields: _Fields, cases: list[Case], no_case) -> list[str]:
    covered = {(case.route, path) for case in cases for path in case.fields()}
    return [
        f'{route}: {model}.{path.rpartition(".")[2]} (at {path}) has no case. Add a '
        f'Case with R(<kind of record>) there to '
        f'{_case_file(owner).replace(".", "/")}.py, or say in NO_CASE there why '
        "it names no organization's record."
        for (route, path), (model, owner) in sorted(fields.items())
        if (route, path) not in covered and (route, path) not in no_case
    ]


class TestEveryIdFieldHasACase:
    def test_no_id_field_goes_without_a_case_or_a_reason(self) -> None:
        cases = [case for file in _files().values() for case in file.CASES]

        missing = uncovered(body_id_fields(app), cases, _reasons())

        assert not missing, '\n'.join([f'{len(missing)} fields:', *missing])

    def test_every_reason_is_still_about_a_field(self) -> None:
        stale = sorted(set(_reasons()) - set(body_id_fields(app)))

        assert not stale, stale


@pytest.mark.parametrize('owner', sorted(_files()))
async def test_another_organizations_id_is_answered_as_an_unknown_one(
    owner, db_session, async_engine_fixture, monkeypatch
) -> None:
    helper = ModuleTestHelper(db_session)
    modules = ['core', *(m.metadata.name for m in module_registry.get_all())]
    sessions = async_sessionmaker(async_engine_fixture, expire_on_commit=False)
    monkeypatch.setattr(database, 'async_engine', async_engine_fixture)
    monkeypatch.setattr(database, 'AsyncSessionLocal', sessions)
    made = []
    for name in ('ours', 'theirs'):
        organization = helper.create_org(name, modules)
        user = helper.create_user(organization, email=f'{name}@example.com')
        made.append((organization.id, user.id, auth_headers_for(user)))
    db_session.commit()

    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
        world = World(client, async_engine_fixture, sessions, datetime.now(UTC))
        async with world.serving():
            ours, theirs = (Org(world, *each) for each in made)
            wrong = []
            for case in _files()[owner].CASES:
                wrong.extend(await tried(case, ours, theirs))

    assert not wrong, '\n'.join([f'{len(wrong)} problems:', *wrong])
