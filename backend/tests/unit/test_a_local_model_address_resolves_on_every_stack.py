"""The address the provider picker fills in for a local model resolves.

The picker offers Ollama, LM Studio and vLLM at ``host.docker.internal`` — the
host the backend's container runs on. Docker Desktop provides that name; Docker
on Linux, where a production install runs, does not, unless the service maps
it to the host's gateway. Without the mapping the address the form fills in
fails to resolve on the very servers it is meant for.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)

_PROVIDERS = 'frontend/src/modules/settings/components/ai/providers.ts'


def _local_model_hosts() -> set[str]:
    """The hosts of the plain-http defaults: the local model servers."""
    source = (_REPO_ROOT / _PROVIDERS).read_text(encoding='utf-8')
    return set(re.findall(r'defaultBaseUrl:\s*"http://([^:/"]+)', source))


def _backend_hosts(compose: str) -> list[str]:
    services = yaml.safe_load((_REPO_ROOT / compose).read_text(encoding='utf-8'))[
        'services'
    ]
    return services['backend'].get('extra_hosts', [])


def test_the_picker_offers_a_local_model_host() -> None:
    assert _local_model_hosts() == {'host.docker.internal'}


@pytest.mark.parametrize('compose', ['docker-compose.yml', 'docker-compose.prod.yml'])
def test_the_backend_resolves_the_local_model_host(compose: str) -> None:
    mapped = _backend_hosts(compose)
    for host in _local_model_hosts():
        assert f'{host}:host-gateway' in mapped, (
            f'{compose} does not map {host} for the backend, so the local model '
            'address the provider picker fills in does not resolve on Linux.'
        )
