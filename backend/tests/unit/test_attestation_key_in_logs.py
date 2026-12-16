"""A request path never carries a live attestation key into the log.

The key is the address's own path segment, so every place that writes the
request path — the application's access line and a server's access record —
has to put ``redacted`` there instead.
"""

from __future__ import annotations

import logging
from pathlib import Path

import pytest
import yaml

from app._middleware import PerformanceMiddleware
from app.core.logging import (
    RedactSecretsFilter,
    configure_logging,
    redact_path_secrets,
)

BACKEND_ROOT = Path(__file__).resolve().parents[2]
LOG_CONFIG = BACKEND_ROOT / 'log_config.yaml'
SECRET = 'a-live-attestation-key_value'


@pytest.fixture(autouse=True)
def _restore_logging():
    root = logging.getLogger()
    saved_handlers = list(root.handlers)
    saved_level = root.level
    yield
    root.handlers[:] = saved_handlers
    root.setLevel(saved_level)


class TestRedactPathSecrets:
    @pytest.mark.parametrize(
        'request_path',
        [
            pytest.param(f'/public/equipment/attestation/{SECRET}', id='open-current'),
            pytest.param(
                f'/public/equipment/attestation/{SECRET}/confirm',
                id='confirm-current',
            ),
            pytest.param(
                f'/public/equipment/attestation/{SECRET}/dispute',
                id='dispute-current',
            ),
            pytest.param(
                f'/api/v1/equipment/public/attestation/{SECRET}',
                id='older-api-path',
            ),
            pytest.param(f'/public/attestation/{SECRET}', id='older-page-path'),
        ],
    )
    def test_the_attestation_key_is_replaced(self, request_path):
        masked = redact_path_secrets(request_path)

        assert SECRET not in masked
        assert '/attestation/redacted' in masked
        assert masked.endswith(request_path[request_path.index(SECRET) + len(SECRET) :])

    def test_other_paths_are_left_alone(self):
        path = '/api/v1/equipment/campaigns/1234'
        assert redact_path_secrets(path) == path

    def test_a_query_after_the_key_does_not_hide_it(self):
        masked = redact_path_secrets(
            f'/public/equipment/attestation/{SECRET}/confirm?lang=pl'
        )
        assert SECRET not in masked
        assert masked.endswith('/attestation/redacted/confirm?lang=pl')


class TestRedactSecretsFilter:
    def _record(self, msg, args=()):
        return logging.LogRecord(
            name='test',
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg=msg,
            args=args,
            exc_info=None,
        )

    def test_an_already_formatted_access_line_is_masked(self):
        record = self._record(
            f'127.0.0.1 - "GET /public/equipment/attestation/{SECRET}" 200'
        )

        assert RedactSecretsFilter().filter(record) is True

        assert SECRET not in record.getMessage()
        assert '/public/equipment/attestation/redacted' in record.getMessage()

    def test_a_server_access_record_with_mapping_args_is_masked(self):
        # gunicorn's access record carries its request line in the args
        # mapping, not in the format string.
        record = self._record(
            '%(h)s - "%(r)s" %(s)s',
            {
                'h': '127.0.0.1',
                'r': (f'GET /public/equipment/attestation/{SECRET}/confirm HTTP/1.1'),
                's': 200,
            },
        )

        assert RedactSecretsFilter().filter(record) is True

        message = record.getMessage()
        assert SECRET not in message
        assert '/public/equipment/attestation/redacted/confirm' in message
        assert message.startswith('127.0.0.1 - "GET ')

    def test_a_message_without_a_key_is_untouched(self):
        record = self._record('ValueError refused %s %s', ('GET', '/api/v1/items'))
        args = record.args

        assert RedactSecretsFilter().filter(record) is True

        assert record.args is args
        assert record.getMessage() == 'ValueError refused GET /api/v1/items'


class TestTheFilterIsWired:
    def test_configured_handlers_mask_server_access_records(
        self, tmp_path, monkeypatch
    ):
        monkeypatch.setenv('TESTING', 'false')

        configure_logging(level=logging.INFO, log_dir=str(tmp_path))

        for handler in logging.getLogger().handlers:
            assert any(
                isinstance(filter_, RedactSecretsFilter) for filter_ in handler.filters
            )

    def test_the_yaml_console_handler_masks_server_access_records(self):
        config = yaml.safe_load(LOG_CONFIG.read_text())

        assert 'redact_secrets' in config['handlers']['console']['filters']
        assert (
            config['filters']['redact_secrets']['()']
            == 'app.core.logging.RedactSecretsFilter'
        )


def test_the_access_line_masks_the_path():
    """The middleware logs through the helper, not only through a handler."""
    from starlette.applications import Starlette
    from starlette.responses import PlainTextResponse
    from starlette.routing import Route
    from starlette.testclient import TestClient

    async def handler(request):
        return PlainTextResponse('ok')

    app = Starlette(routes=[Route(f'/public/equipment/attestation/{SECRET}', handler)])
    app.add_middleware(PerformanceMiddleware)

    records: list[str] = []

    class _Collect(logging.Handler):
        def emit(self, record):
            records.append(record.getMessage())

    middleware_logger = logging.getLogger('app.middleware')
    handler_ = _Collect()
    middleware_logger.addHandler(handler_)
    middleware_logger.setLevel(logging.INFO)
    try:
        with TestClient(app) as client:
            response = client.get(f'/public/equipment/attestation/{SECRET}')
    finally:
        middleware_logger.removeHandler(handler_)

    assert response.status_code == 200
    assert any('redacted' in message for message in records)
    assert all(SECRET not in message for message in records)
