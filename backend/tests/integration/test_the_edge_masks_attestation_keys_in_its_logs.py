"""Tree guard: the SPA's nginx never logs an attestation key verbatim.

The attestation page's address and the API calls it makes carry the holder's
key as a path segment, and the page's asset requests carry that address in
``Referer``. In production the frontend container's access log goes to
journald, so the access line has to replace the key with ``redacted`` in both
places while keeping the rest of the path and the unchanged paths intact.

The rule lives in ``backend/scripts/check_edge_public_routes.py`` next to the
other edge checks; ``INVENTARI_REPO_ROOT`` names the checkout in the backend
container (``docker-compose.yml`` mounts it at ``/repo``).
"""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import pytest

_CHECKER = (
    Path(__file__).resolve().parents[2] / 'scripts' / 'check_edge_public_routes.py'
)


def _load_checker():
    spec = importlib.util.spec_from_file_location('check_edge_public_routes', _CHECKER)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _nginx_conf() -> str:
    root = Path(os.environ.get('INVENTARI_REPO_ROOT') or _CHECKER.parents[2])
    nginx = root / 'frontend' / 'nginx.conf'
    assert nginx.exists(), (
        f'{nginx} is not reachable, so this check would measure nothing; run on '
        'the host, or point INVENTARI_REPO_ROOT at the checkout — '
        'docker-compose.yml mounts it for the backend service.'
    )
    return nginx.read_text()


@pytest.mark.integration
class TestTheEdgeMasksAttestationKeysInItsLogs:
    def test_the_shipped_config_masks_the_request_path_and_referer(self) -> None:
        problems = _load_checker().check_nginx_log_masking(_nginx_conf())
        assert not problems, '\n  '.join(
            ['the edge would write a live attestation key to its log:', *problems]
        )

    def test_the_check_refuses_a_format_that_logs_the_raw_request_path(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        raw = conf.replace('"$masked_request"', '"$request"', 1)
        assert raw != conf, 'the shipped log format has no masked request field'
        problems = checker.check_nginx_log_masking(raw)
        assert any('access_log' in problem for problem in problems), repr(problems)

    def test_the_check_refuses_a_format_that_logs_the_raw_referer(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        raw = conf.replace('"$masked_referer"', '"$http_referer"', 1)
        assert raw != conf, 'the shipped log format has no masked Referer field'
        problems = checker.check_nginx_log_masking(raw)
        assert any('access_log' in problem for problem in problems), repr(problems)

    def test_the_check_refuses_a_server_left_on_the_inherited_access_log(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        line = '    access_log /var/log/nginx/access.log main_masked;\n'
        assert line in conf, 'the shipped server has no masked access_log line'
        problems = checker.check_nginx_log_masking(conf.replace(line, '', 1))
        assert any('never sets `access_log`' in problem for problem in problems), repr(
            problems
        )

    def test_the_check_refuses_an_error_log_that_keeps_request_lines(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        line = '    error_log /var/log/nginx/error.log crit;\n'
        assert line in conf, 'the shipped server has no raised error_log level'
        problems = checker.check_nginx_log_masking(conf.replace(line, '', 1))
        assert any('error_log' in problem for problem in problems), repr(problems)

    def test_the_check_refuses_a_request_map_that_leaves_the_key_alone(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        unmasked = conf.replace(
            '(?<req_prefix>.*?/attestation/)', '(?<req_prefix>.*?/other/)', 1
        )
        assert unmasked != conf, 'the shipped request map has no attestation pattern'
        problems = checker.check_nginx_log_masking(unmasked)
        assert any('request path' in problem for problem in problems), repr(problems)

    def test_the_check_refuses_a_referer_map_that_leaves_the_key_alone(self) -> None:
        checker = _load_checker()
        conf = _nginx_conf()
        unmasked = conf.replace(
            '(?<ref_prefix>.*?/attestation/)', '(?<ref_prefix>.*?/other/)', 1
        )
        assert unmasked != conf, 'the shipped Referer map has no attestation pattern'
        problems = checker.check_nginx_log_masking(unmasked)
        assert any('Referer header' in problem for problem in problems), repr(problems)
