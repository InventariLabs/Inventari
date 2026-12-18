"""An id from a request body names a row this organization may use, or nothing.

The scoped session filters the SELECTs a module runs; it cannot see a foreign
key a request body puts on a row. The shared check behind every such write
answers one question — is the row this organization's, or shared by all of
them — and treats another organization's row exactly as an unknown one.

Built-in units are the shared half: they carry no organization and every
tenant is meant to name them. Another organization's custom unit is the
foreign half: refused, without confirming that it exists.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db_utils import ensure_org_visible_ids_async
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.uom import Uom, UomCategory
from tests.integration._shelf import run_in_async_session

pytestmark = pytest.mark.integration


def _missing(item_id: uuid.UUID) -> Exception:
    return LookupError(str(item_id))


def _unit(db: Session, org: Organization, *, name: str, symbol: str) -> Uom:
    category = db.scalars(
        select(UomCategory).where(UomCategory.organization_id.is_(None))
    ).first()
    assert category is not None
    unit = Uom(
        organization_id=org.id,
        category_id=category.id,
        name=name,
        symbol=symbol,
    )
    db.add(unit)
    db.commit()
    db.refresh(unit)
    return unit


def test_the_check_allows_own_and_shared_rows_and_refuses_the_rest(
    db_session: Session,
    async_engine_fixture: Any,
    h: ModuleTestHelper,
) -> None:
    mine = h.create_org('Reference Owner', ['core'])
    theirs = h.create_org('Reference Stranger', ['core'])
    built_in = h.get_uom('pcs')
    own_unit = _unit(db_session, mine, name='Own Unit', symbol='ou')
    foreign_unit = _unit(db_session, theirs, name='Foreign Unit', symbol='fu')

    async def check(session: Any) -> None:
        await ensure_org_visible_ids_async(
            session,
            mine.id,
            [],
            id_column=Uom.id,
            owner_column=Uom.organization_id,
            not_found=_missing,
        )
        await ensure_org_visible_ids_async(
            session,
            mine.id,
            [built_in.id, own_unit.id],
            id_column=Uom.id,
            owner_column=Uom.organization_id,
            not_found=_missing,
        )
        with pytest.raises(LookupError):
            await ensure_org_visible_ids_async(
                session,
                mine.id,
                [foreign_unit.id],
                id_column=Uom.id,
                owner_column=Uom.organization_id,
                not_found=_missing,
            )
        with pytest.raises(LookupError):
            await ensure_org_visible_ids_async(
                session,
                mine.id,
                [uuid.uuid4()],
                id_column=Uom.id,
                owner_column=Uom.organization_id,
                not_found=_missing,
            )

    run_in_async_session(async_engine_fixture, check)
