"""Unit tests for the ``map_service_errors`` decorator (AGENTS.md §3).

Verifies the mapping of the exceptions ``app.main`` has no handler for,
and the pass-through of everything else, for both sync and async wrapped
functions.
"""

import asyncio
import json

import pytest

from app.core.exceptions import (
    AppException,
    ConflictException,
    ConflictRejectionError,
    EntityNotFoundError,
    ForbiddenException,
    NotFoundException,
    PeriodClosedError,
    QuotaExceededError,
    ServiceRejectionError,
    map_service_errors,
)
from app.core.scoped_session import TenantIsolationError
from app.i18n.service import get_error_message
from app.main import entity_not_found_handler


class TestMapServiceErrorsSync:
    """Sync variant of the decorator."""

    def test_permission_error_maps_to_403(self):
        @map_service_errors
        def failing_service():
            raise PermissionError('access denied')

        with pytest.raises(ForbiddenException) as excinfo:
            failing_service()
        assert excinfo.value.status_code == 403
        assert excinfo.value.detail == {
            'code': 'FORBIDDEN',
            'message': 'access denied',
        }

    def test_interceptor_error_maps_to_422(self):
        from app.core.interceptors import InterceptorError

        @map_service_errors
        def failing_service():
            raise InterceptorError('item is currently lent out')

        with pytest.raises(AppException) as excinfo:
            failing_service()
        assert excinfo.value.status_code == 422
        assert excinfo.value.detail['message'] == 'item is currently lent out'

    def test_not_found_exception_passes_through(self):
        @map_service_errors
        def failing_service():
            raise NotFoundException('item')

        with pytest.raises(NotFoundException) as excinfo:
            failing_service()
        assert excinfo.value.status_code == 404

    def test_conflict_exception_passes_through(self):
        @map_service_errors
        def failing_service():
            raise ConflictException('DUPLICATE', 'duplicate name')

        with pytest.raises(ConflictException) as excinfo:
            failing_service()
        assert excinfo.value.status_code == 409

    def test_success_returns_result(self):
        @map_service_errors
        def ok_service():
            return {'ok': True}

        assert ok_service() == {'ok': True}


class TestMapServiceErrorsAsync:
    """Async variant of the decorator."""

    def test_permission_error_maps_to_403(self):
        @map_service_errors
        async def failing_service():
            raise PermissionError('access denied')

        with pytest.raises(ForbiddenException) as excinfo:
            asyncio.run(failing_service())
        assert excinfo.value.status_code == 403
        assert excinfo.value.detail == {
            'code': 'FORBIDDEN',
            'message': 'access denied',
        }

    def test_interceptor_error_maps_to_422(self):
        from app.core.interceptors import InterceptorError

        @map_service_errors
        async def failing_service():
            raise InterceptorError('item is currently lent out')

        with pytest.raises(AppException) as excinfo:
            asyncio.run(failing_service())
        assert excinfo.value.status_code == 422

    def test_not_found_exception_passes_through(self):
        @map_service_errors
        async def failing_service():
            raise NotFoundException('item')

        with pytest.raises(NotFoundException) as excinfo:
            asyncio.run(failing_service())
        assert excinfo.value.status_code == 404

    def test_success_returns_result(self):
        @map_service_errors
        async def ok_service():
            return {'ok': True}

        assert asyncio.run(ok_service()) == {'ok': True}


class TestServiceRefusalsAreLeftToTheApp:
    """A service's refusal has one mapping, the handlers in ``app.main``.

    The decorator hands it on untouched, so a route answers it the same with
    the decorator or without.
    """

    @pytest.mark.parametrize(
        'refusal',
        [
            ServiceRejectionError('storage_not_found'),
            ConflictRejectionError('storage_not_found'),
            EntityNotFoundError('recipe'),
            PeriodClosedError('period is closed'),
            ValueError('invalid business input'),
        ],
        ids=lambda refusal: type(refusal).__name__,
    )
    def test_the_refusal_passes_through_sync_and_async(self, refusal):
        @map_service_errors
        def failing_service():
            raise refusal

        @map_service_errors
        async def failing_service_async():
            raise refusal

        with pytest.raises(type(refusal)):
            failing_service()
        with pytest.raises(type(refusal)):
            asyncio.run(failing_service_async())

    def test_unmapped_exception_propagates_unchanged(self):
        @map_service_errors
        def buggy_service():
            raise TypeError('not a service error')

        with pytest.raises(TypeError, match='not a service error'):
            buggy_service()


class TestEntityNotFoundAnswer:
    """The slug — not the ``detail`` sentence — drives code and message.

    Passing the sentence through would produce
    ``code='RECIPE 42 NOT FOUND_NOT_FOUND'`` and echo the raw i18n key back
    as the message.
    """

    def test_the_body_is_a_clean_translated_envelope(self):
        response = asyncio.run(
            entity_not_found_handler(
                None, EntityNotFoundError('recipe', 'Recipe 42 not found')
            )
        )

        assert response.status_code == 404
        assert json.loads(response.body)['detail'] == {
            'code': 'RECIPE_NOT_FOUND',
            'message': get_error_message('recipe_not_found', 'en'),
        }

    def test_default_detail_is_derived_from_the_slug(self):
        exc = EntityNotFoundError('cost_line')
        assert exc.resource == 'cost_line'
        assert str(exc) == 'cost_line not found'


class TestLlmPurposeUnboundMapping:
    """An unbound AI purpose is a configuration gap, not a broken request.

    Left unmapped it would fall through to the global handler as a 500
    carrying the raw purpose key inside two glued sentence prefixes.
    """

    def test_maps_to_503_with_a_code_and_without_the_raw_key(self):
        from app.core.llm.errors import LlmPurposeUnboundError

        @map_service_errors
        def failing_service():
            raise LlmPurposeUnboundError('recipes.text_parse')

        with pytest.raises(AppException) as excinfo:
            failing_service()
        assert excinfo.value.status_code == 503
        detail = excinfo.value.detail
        assert detail['code'] == 'LLM_PURPOSE_UNBOUND'
        assert 'recipes.text_parse' not in detail['message']

    def test_the_transport_errors_stay_out_of_the_way(self):
        """``LlmPurposeUnboundError`` subclasses ``RuntimeError``; the mapping
        must key on the type itself so transport failures keep their own 503
        message rather than being told to go configure something."""

        from app.core.llm.errors import LlmTransportError

        @map_service_errors
        def failing_service():
            raise LlmTransportError('connection refused')

        with pytest.raises(LlmTransportError):
            failing_service()


class TestTheLimitAndTheGuardAreEachTheirOwn:
    """The item limit is a refusal with its own envelope; the tenant guard is not a refusal.

    Both must not travel as a bare ``PermissionError``, or whatever answers
    one answers the other: a route that caught the limit also caught the
    guard's message — table names, row ids, the organization's id — and sent
    it to the client as the reason for a 403.
    """

    def test_the_item_limit_answers_in_the_forbidden_envelope(self):
        @map_service_errors
        def at_the_limit():
            raise QuotaExceededError('Item limit reached for this organization.')

        with pytest.raises(AppException) as excinfo:
            at_the_limit()
        assert excinfo.value.status_code == 403
        assert excinfo.value.detail == {
            'code': 'FORBIDDEN',
            'message': 'Item limit reached for this organization.',
        }

    def test_a_tenant_isolation_violation_is_left_to_the_global_handler(self):
        @map_service_errors
        async def crossing():
            raise TenantIsolationError('Tenant isolation violation: Item ...')

        with pytest.raises(TenantIsolationError):
            asyncio.run(crossing())
