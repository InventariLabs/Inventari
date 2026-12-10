"""The production server keeps PID 1, so Docker's SIGTERM reaches gunicorn.

``docker stop`` signals the container's PID 1. A shell left in front of the
server stays PID 1 and the signal never reaches the arbiter: the stop waits
out the whole grace period and Docker kills the container. ``exec`` replaces
that shell, so gunicorn receives the signal and drains its workers.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)


class TestTheProductionServerOwnsPidOne:
    def test_the_image_starts_gunicorn_with_exec(self) -> None:
        dockerfile = (_REPO_ROOT / 'backend' / 'Dockerfile').read_text(encoding='utf-8')

        assert 'CMD exec gunicorn app.main:app' in dockerfile

    def test_the_production_stack_starts_gunicorn_with_exec(self) -> None:
        compose = yaml.safe_load(
            (_REPO_ROOT / 'docker-compose.prod.yml').read_text(encoding='utf-8')
        )

        command = compose['services']['backend']['command']

        assert command[:2] == ['/bin/sh', '-c']
        assert command[2].startswith('exec gunicorn app.main:app')
