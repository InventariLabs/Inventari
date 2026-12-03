"""A row a module refuses is reported in the module's own words, with its code.

An import writes each row through the same door as the form, so a module's
interceptor can refuse it. The report carries that refusal as the form would
answer it: the module's sentence and the module's ``code``.
"""

from typing import Any
from uuid import UUID

import pandas as pd
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.context import ModuleContext
from app.core.contracts import UserContextDTO
from app.core.interceptors import (
    InterceptorError,
    ItemInterceptor,
    interceptor_pipeline,
)
from app.services import partner_service
from app.services.items._import import import_items
from app.services.partner_import import import_partners

SENTENCE = 'This record is held by an open repair'
CODE = 'RECORD_UNDER_REPAIR'


class _Veto(ItemInterceptor):
    async def before_update(
        self, item_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        raise InterceptorError(SENTENCE, error_code=CODE)


def _csv(rows: list[dict]) -> bytes:
    return pd.DataFrame(rows).to_csv(index=False).encode()


def _ctx(user) -> UserContextDTO:
    return UserContextDTO(
        id=user.id, organization_id=user.organization_id, role='admin'
    )


@pytest.mark.integration
@pytest.mark.asyncio
class TestAnImportRowAModuleRefusesSaysWhy:
    async def test_an_overwritten_product_row_carries_the_modules_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user,
        async_test_storage_location,
    ):
        sheet = _csv([{'Name': 'Drill', 'SKU': 'DR-1', 'Quantity': 1}])
        mapping = {'name': 'Name', 'sku': 'SKU', 'quantity': 'Quantity'}
        first = await import_items(
            real_async_db_session,
            sheet,
            'stock.csv',
            mapping,
            _ctx(async_test_user),
        )
        assert first['imported'] == 1, first
        await real_async_db_session.commit()

        veto = _Veto()
        interceptor_pipeline.register_item_interceptor(veto)
        try:
            result = await import_items(
                real_async_db_session,
                sheet,
                'stock.csv',
                mapping,
                _ctx(async_test_user),
                on_label_match='overwrite',
            )
        finally:
            interceptor_pipeline.unregister_item_interceptor(veto)

        assert (result['updated'], result['failed']) == (0, 1), result
        assert result['errors'] == [{'row': 1, 'error': SENTENCE, 'code': CODE}]

    async def test_a_partner_row_carries_the_modules_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user,
        monkeypatch,
    ):
        async def refuse(*args: Any, **kwargs: Any) -> None:
            raise InterceptorError(SENTENCE, error_code=CODE)

        monkeypatch.setattr(partner_service, 'create_async', refuse)

        result = await import_partners(
            real_async_db_session,
            _csv([{'Name': 'Acme'}]),
            'partners.csv',
            {'name': 'Name'},
            _ctx(async_test_user),
        )

        assert result['errors'] == [{'row': 1, 'error': SENTENCE, 'code': CODE}]
