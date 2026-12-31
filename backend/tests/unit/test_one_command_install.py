"""`scripts/install.sh` installs a release with one command, and the guides open with it.

Six steps and a fork between building and downloading the images made a
reader give up before the first command. The installer asks only what the
reader alone knows, does the rest in the order that keeps a new installation
out of a stranger's hands — the administrator first, the proxy and its public
certificate after — and can be run again: a finished installation is left as
it is, and a failed step is where the next run continues.

Its ``update`` mode moves such an installation to a later release the same way:
a backup before any service changes, one that a resumed run does not replace
with a copy of a half-migrated database, and a stop at whatever the new release
needs and ``.env`` lacks.

The script runs for real here, under the system's ``sh``, with ``git`` cloning
a local repository that carries the release tag and ``scripts/init-env.sh``
writing the real ``.env``. The commands that need a server — ``docker``,
``curl``, ``tailscale``, ``getent``, ``sudo`` — are stand-ins that record how
they were called and answer from a state directory, so what is pinned is the
script's own decisions: what it runs, in which order, what it asks, what it
says and when it stops. That the stack really comes up, the certificate is
issued and the sign-in works was walked on a clean machine.
"""

from __future__ import annotations

import contextlib
import fcntl
import os
import pty
import re
import shutil
import stat
import subprocess
import termios
from collections.abc import Callable
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_INSTALLER = _REPO_ROOT / 'scripts/install.sh'
_SH = shutil.which('sh') or '/bin/sh'
_GIT = shutil.which('git') or '/usr/bin/git'
# GitHub runs a step's `run` under bash -e.
_BASH = shutil.which('bash') or '/bin/bash'
_PASSWORD = 'Correct-Horse-7'
_ONE_LINE = (
    'curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/'
    'download/install.sh | sh -s -- {mode}'
)

#: The files of a release the installer reads; the rest of the tree is not
#: needed to decide anything it does.
_RELEASE_FILES = (
    'scripts/init-env.sh',
    '.env.production.example',
    'backend/pyproject.toml',
    'docker-compose.prod.yml',
    'docker-compose.images.yml',
    'docker-compose.modules.yml',
    'docker-compose.tailscale.yml',
)

#: What the installer asks of the release's scripts/module.sh is pinned here;
#: what that script does with it is its own tests' matter.
_FAKE_MODULE_SH = r"""#!/bin/sh
printf 'module.sh %s\n' "$*" >> "$FAKE_STATE/calls"
[ ! -e "$FAKE_STATE/module-$1-fails" ]
"""

_FAKE_DOCKER = r"""#!/bin/sh
state="$FAKE_STATE"
printf '%s\n' "$*" >> "$state/calls"
if [ "$1" != compose ]; then
    case "$1" in
        info) [ ! -e "$state/docker-down" ] ;;
        image)
            case "$3" in inventari-frontend-modules:*) exit 1 ;; esac
            [ ! -e "$state/pull-fails" ] || [ ! -e "$state/no-local-images" ] ;;
        *) true ;;
    esac
    exit $?
fi
shift
# The value named in `required` is one the files of the later releases require:
# without it in .env, Compose reads nothing of them.
unreadable() {
    [ -e "$state/required" ] && grep -q '^SETTING_OF_' .env.production.example || return 1
    name=$(cat "$state/required")
    ! grep -q "^$name=." .env || return 1
    echo "required variable $name is missing a value" >&2
}
case "$*" in
    "version --short") cat "$state/compose-version" 2>/dev/null || echo 2.40.3 ;;
    "ps --status running --services")
        ! unreadable || exit 15
        cat "$state/running" 2>/dev/null || true ;;
    "pull --ignore-pull-failures") true ;;
    "config --images")
        printf 'ghcr.io/inventarilabs/inventari-backend:1\npostgres:17-alpine\n'
        ! grep -q 'modules\.yml' .env || echo inventari-frontend-modules:1 ;;
    "up -d --pull never --scale caddy=0") printf 'db\nbackend\nfrontend\n' > "$state/running" ;;
    "config -q") ! unreadable || exit 15 ;;
    "exec -T -e BACKUP_ONCE=true db-backup /usr/local/bin/backup.sh")
        [ ! -e "$state/backup-fails" ] || exit 1
        mkdir -p backups/last && grep '^INVENTARI_VERSION=' .env > backups/last/dump ;;
    "up -d --force-recreate --pull never")
        rm -f "$state/backend-down"
        printf 'db\nbackend\nfrontend\ncaddy\n' > "$state/running" ;;
    "exec -T backend python manage.py db upgrade")
        [ ! -e "$state/migration-fails" ] || { echo 'deadlock detected' >&2; exit 1; } ;;
    "up -d --pull never")
        [ ! -e "$state/proxy-fails" ] && printf 'db\nbackend\nfrontend\ncaddy\n' > "$state/running" ;;
    "exec -T backend curl -sf http://localhost:8000/health/ready") [ ! -e "$state/backend-down" ] ;;
    "exec -T backend curl -sf http://localhost:8000/api/v1/auth/init-status")
        if [ -e "$state/admin" ]; then echo '{"is_initialized":true,"is_demo":false}'
        else echo '{"is_initialized":false,"is_demo":false}'; fi ;;
    "exec -T backend sh -c "*)
        cat > "$state/admin-stdin"
        # Run the line it was given, with python answering its arguments.
        (
            shift 5
            python() { printf '%s\n' "$*" > "$state/admin-arguments"; }
            line=$(printf '%s' "$1" | sed 's/exec python/python/')
            shift 2
            eval "$line" < "$state/admin-stdin"
        )
        eval "email=\${$#}"
        printf '%s\n' "$email" > "$state/admin" ;;
    "cp caddy:/data/caddy/pki/authorities/local/root.crt "*)
        eval "target=\${$#}"
        echo 'ROOT CERTIFICATE' > "$target" ;;
    *) echo "fake docker: unexpected: compose $*" >&2; exit 3 ;;
esac
"""

_FAKE_CURL = """#!/bin/sh
printf 'curl %s\\n' "$*" >> "$FAKE_STATE/calls"
grep -qx caddy "$FAKE_STATE/running" 2>/dev/null
"""

_FAKE_GETENT = """#!/bin/sh
[ ! -e "$FAKE_STATE/no-dns" ] && echo "203.0.113.7 $2"
"""

_FAKE_TAILSCALE = """#!/bin/sh
printf 'tailscale %s\\n' "$*" >> "$FAKE_STATE/calls"
case "$1" in
    status) cat "$FAKE_STATE/tailscale.json" ;;
    up) sed -i 's/"NeedsLogin"/"Running"/' "$FAKE_STATE/tailscale.json" ;;
esac
"""

_FAKE_SUDO = """#!/bin/sh
printf 'sudo %s\\n' "$*" >> "$FAKE_STATE/calls"
exec "$@"
"""

_FAKE_SS = """#!/bin/sh
case "$*" in
    *:5353*) cat "$FAKE_STATE/mdns" ;;
    *) cat "$FAKE_STATE/ports" ;;
esac 2>/dev/null || true
"""

_FAKE_UNAME = """#!/bin/sh
[ "$1" = -n ] && echo Box.lan || exec /bin/uname "$@"
"""

#: Installing Avahi opens its socket.
_FAKE_APT_GET = """#!/bin/sh
printf 'apt-get %s\\n' "$*" >> "$FAKE_STATE/calls"
[ ! -e "$FAKE_STATE/apt-fails" ] || exit 1
case "$*" in
    *avahi-daemon*) echo 'UNCONN 0 0 0.0.0.0:5353 0.0.0.0:*' > "$FAKE_STATE/mdns" ;;
esac
"""

#: The distribution's packages: `apt-packages` holds "<name> <candidate>" lines.
_FAKE_DPKG_QUERY = """#!/bin/sh
[ -e "$FAKE_STATE/distribution-docker" ] && printf installed
"""

_FAKE_APT_CACHE = """#!/bin/sh
candidate=$(sed -n "s/^$2 //p" "$FAKE_STATE/apt-packages" 2>/dev/null)
[ -z "$candidate" ] || printf '%s:\\n  Installed: (none)\\n  Candidate: %s\\n' "$2" "$candidate"
"""

_TAILNET_STATUS = """{
  "Version": "1.90.0",
  "BackendState": "%s",
  "Self": {"DNSName": "box.tail1234.ts.net.", "HostName": "box"},
  "CertDomains": [
    "box.tail1234.ts.net"
  ],
  "Peer": {}
}
"""


def _version() -> str:
    found = re.search(
        r'^version = "([^"]+)"',
        (_REPO_ROOT / 'backend/pyproject.toml').read_text(encoding='utf-8'),
        re.M,
    )
    assert found
    return found.group(1)


#: Two releases after the installed one; the first adds a setting to the example.
_NEXT = '99.0.0'
_AFTER_NEXT = '99.0.1'


@pytest.fixture(scope='module')
def release(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A repository holding a release under its tag, and two later ones."""
    origin = tmp_path_factory.mktemp('origin')
    for name in _RELEASE_FILES:
        (origin / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(_REPO_ROOT / name, origin / name)
    (origin / 'scripts/module.sh').write_text(_FAKE_MODULE_SH, encoding='utf-8')
    env = {
        **os.environ,
        'GIT_AUTHOR_NAME': 'test',
        'GIT_AUTHOR_EMAIL': 'test@example.com',
        'GIT_COMMITTER_NAME': 'test',
        'GIT_COMMITTER_EMAIL': 'test@example.com',
        'GIT_CONFIG_GLOBAL': '/dev/null',
    }
    for command in (
        [_GIT, 'init', '-q', '-b', 'main'],
        [_GIT, 'add', '-A'],
        [_GIT, 'commit', '-q', '-m', 'release'],
        [_GIT, 'tag', '-a', f'v{_version()}', '-m', 'release'],
    ):
        subprocess.run(command, cwd=origin, env=env, check=True)
    for later in (_NEXT, _AFTER_NEXT):
        with (origin / '.env.production.example').open('a') as example:
            example.write(f'SETTING_OF_{later.replace(".", "_")}=\n')
        # The later releases ship a module of their own, named "drive".
        (origin / 'backend/app/modules/drive').mkdir(parents=True, exist_ok=True)
        (origin / 'backend/app/modules/drive/manifest.json').write_text('{}\n')
        for command in (
            [_GIT, 'add', '-A'],
            [_GIT, 'commit', '-q', '--allow-empty', '-m', 'release'],
            [_GIT, 'tag', '-a', f'v{later}', '-m', 'release'],
        ):
            subprocess.run(command, cwd=origin, env=env, check=True)
    return origin


@pytest.fixture
def machine(tmp_path: Path) -> Path:
    """The state the stand-ins answer from, and the directory they live in."""
    state = tmp_path / 'state'
    state.mkdir()
    (state / 'calls').write_text('', encoding='utf-8')
    (state / 'tailscale.json').write_text(_TAILNET_STATUS % 'Running', encoding='utf-8')
    shims = tmp_path / 'bin'
    shims.mkdir()
    for name, body in (
        ('docker', _FAKE_DOCKER),
        ('curl', _FAKE_CURL),
        ('getent', _FAKE_GETENT),
        ('tailscale', _FAKE_TAILSCALE),
        ('sudo', _FAKE_SUDO),
        ('ss', _FAKE_SS),
        ('uname', _FAKE_UNAME),
        ('apt-get', _FAKE_APT_GET),
        ('dpkg-query', _FAKE_DPKG_QUERY),
        ('apt-cache', _FAKE_APT_CACHE),
    ):
        (shims / name).write_text(body, encoding='utf-8')
        (shims / name).chmod(0o755)
    return state


def _environment(machine: Path, release: Path) -> dict[str, str]:
    return {
        **os.environ,
        'PATH': f'{machine.parent / "bin"}:{os.environ["PATH"]}',
        'FAKE_STATE': str(machine),
        'INVENTARI_DIR': str(machine.parent / 'opt-inventari'),
        'INVENTARI_REPO': str(release),
        'INVENTARI_VERSION': _version(),
        'INVENTARI_ADMIN_PASSWORD': _PASSWORD,
        'GIT_CONFIG_GLOBAL': '/dev/null',
    }


def _install(
    machine: Path, release: Path, *args: str, **env: str
) -> subprocess.CompletedProcess[str]:
    """Run the installer with no terminal behind it, as a pipe from curl has."""
    return subprocess.run(
        [_SH, str(_INSTALLER), *args],
        env={**_environment(machine, release), **env},
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        start_new_session=True,  # no controlling terminal: /dev/tty is not there
        timeout=120,
    )


def _server(
    machine: Path, release: Path, **env: str
) -> subprocess.CompletedProcess[str]:
    return _install(
        machine,
        release,
        'vps',
        '--domain',
        'inv.example.com',
        '--email',
        'certs@example.com',
        '--admin-email',
        'admin@example.com',
        **env,
    )


def _create_admin_arguments(machine: Path) -> str:
    """What the line run in the backend's container calls the command with."""
    return (machine / 'admin-arguments').read_text(encoding='utf-8')


def _calls(machine: Path) -> list[str]:
    return (machine / 'calls').read_text(encoding='utf-8').splitlines()


def _env(machine: Path) -> dict[str, str]:
    text = (machine.parent / 'opt-inventari/.env').read_text(encoding='utf-8')
    return dict(re.findall(r'^([A-Z][A-Z0-9_]*)=(.*)$', text, flags=re.M))


# The last words of an installation and of an update.
_WHERE_TO_WRITE = (
    '\nSomething unclear or not working? Tell us: contact@inventari.app\n'
    'and github.com/InventariLabs/Inventari/discussions\n'
)


class TestAServerInstall:
    def test_it_ends_by_printing_the_https_address(
        self, machine: Path, release: Path
    ) -> None:
        result = _server(machine, release)

        assert result.returncode == 0, result.stderr
        assert 'https://inv.example.com' in result.stdout
        assert result.stdout.endswith(_WHERE_TO_WRITE)

    def test_the_administrator_exists_before_the_proxy_starts(
        self, machine: Path, release: Path
    ) -> None:
        """The certificate is public the moment the proxy asks for it."""
        _server(machine, release)
        calls = _calls(machine)

        without_proxy = calls.index('compose up -d --pull never --scale caddy=0')
        admin = next(i for i, c in enumerate(calls) if 'create-admin' in c)
        proxy = calls.index('compose up -d --pull never')
        assert without_proxy < admin < proxy
        assert (machine / 'admin').read_text().strip() == 'admin@example.com'

    def test_the_password_reaches_no_command_line(
        self, machine: Path, release: Path
    ) -> None:
        """sudo logs the commands it runs, and a command line is public."""
        _server(machine, release)

        assert not [call for call in _calls(machine) if _PASSWORD in call]
        assert (machine / 'admin-stdin').read_text().strip() == _PASSWORD

    def test_the_first_organization_takes_the_installing_persons_language(
        self, machine: Path, release: Path
    ) -> None:
        """A Polish machine's first screen does not read "My Organization"."""
        _server(machine, release, LANG='pl_PL.UTF-8', LC_ALL='', LC_MESSAGES='')

        admin = next(call for call in _calls(machine) if 'create-admin' in call)
        assert admin.endswith(' create-admin pl admin@example.com')

    @pytest.mark.parametrize('terminal', ['', 'C', 'C.UTF-8', 'POSIX', 'it_IT.UTF-8'])
    def test_a_terminal_without_a_language_of_the_app_leaves_it_to_the_browser(
        self, machine: Path, release: Path, terminal: str
    ) -> None:
        """A server's terminal is C.UTF-8, which says nothing about the reader."""
        _server(machine, release, LANG=terminal, LC_ALL='', LC_MESSAGES='')

        assert '--lang' not in _create_admin_arguments(machine)

    @pytest.mark.parametrize('terminal, lang', [('pl_PL.UTF-8', 'pl'), ('en_GB', 'en')])
    def test_a_terminal_that_names_a_language_passes_it_on(
        self, machine: Path, release: Path, terminal: str, lang: str
    ) -> None:
        _server(machine, release, LANG=terminal, LC_ALL='', LC_MESSAGES='')

        assert f'--lang {lang} --email' in _create_admin_arguments(machine)

    def test_without_a_terminal_it_says_nothing_about_one(
        self, machine: Path, release: Path
    ) -> None:
        result = _server(machine, release)

        assert result.returncode == 0, result.stderr
        assert '/dev/tty' not in result.stderr

    def test_the_env_holds_the_answers_and_names_the_published_images(
        self, machine: Path, release: Path
    ) -> None:
        """No `-f` in any later command: `.env` names the files."""
        _server(machine, release)
        values = _env(machine)
        env_file = machine.parent / 'opt-inventari/.env'

        assert values['DOMAIN'] == 'inv.example.com'
        assert values['ACME_EMAIL'] == 'certs@example.com'
        assert values['INVENTARI_VERSION'] == _version()
        assert values['COMPOSE_FILE'] == (
            'docker-compose.prod.yml:docker-compose.images.yml'
        )
        assert re.fullmatch(r'[0-9a-f]{64}', values['FERNET_SALT'])
        assert stat.S_IMODE(env_file.stat().st_mode) == 0o600

    def test_the_files_are_a_checkout_of_the_release_tag(
        self, machine: Path, release: Path
    ) -> None:
        """What DEPLOYMENT.md's update moves from one tag to the next."""
        _server(machine, release)

        described = subprocess.run(
            [_GIT, 'describe', '--tags', '--exact-match'],
            cwd=machine.parent / 'opt-inventari',
            capture_output=True,
            text=True,
            check=True,
            env={**os.environ, 'GIT_CONFIG_GLOBAL': '/dev/null'},
        )
        assert described.stdout.strip() == f'v{_version()}'

    def test_fetching_the_release_prints_no_warning(
        self, machine: Path, release: Path
    ) -> None:
        """git's "is not a commit!" about an annotated tag reads like a failure."""
        result = _server(machine, release)

        assert result.returncode == 0, result.stderr
        assert 'warning' not in result.stderr

    def test_the_first_start_is_not_unhealthy_before_a_slow_machine_is_ready(
        self,
    ) -> None:
        compose = yaml.safe_load(
            (_REPO_ROOT / 'docker-compose.prod.yml').read_text(encoding='utf-8')
        )

        assert compose['services']['backend']['healthcheck']['start_period'] == '5m'


class TestRunAgain:
    def test_a_release_not_there_yet_is_fetched_by_the_next_run(
        self, machine: Path, release: Path
    ) -> None:
        """What a stopped fetch leaves must not pass for the release's files."""
        failed = _server(machine, release, INVENTARI_VERSION='98.0.0')

        assert failed.returncode != 0
        assert 'Release 98.0.0 could not be fetched' in failed.stderr
        assert 'they are not saved yet' in failed.stderr

        resumed = _server(machine, release)

        assert resumed.returncode == 0, resumed.stderr
        assert _checked_out(machine) == f'v{_version()}'

    def test_a_finished_installation_is_left_as_it_is_and_says_so(
        self, machine: Path, release: Path
    ) -> None:
        _server(machine, release)
        env_before = (machine.parent / 'opt-inventari/.env').read_bytes()
        (machine / 'calls').write_text('', encoding='utf-8')

        again = _server(machine, release)

        assert again.returncode == 0, again.stderr
        assert 'Nothing was changed' in again.stdout
        changing = [
            call
            for call in _calls(machine)
            if call.startswith(('compose up', 'compose pull', 'compose exec'))
        ]
        assert changing == []
        assert (machine.parent / 'opt-inventari/.env').read_bytes() == env_before

    def test_a_failed_step_says_what_failed_and_the_next_run_continues(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'pull-fails').touch()
        (machine / 'no-local-images').touch()

        failed = _server(machine, release)

        assert failed.returncode != 0
        assert 'Stopped: These images could not be downloaded:' in failed.stderr
        assert 'ghcr.io/inventarilabs/inventari-backend:1' in failed.stderr
        assert 'run the same command again' in failed.stderr
        assert not [c for c in _calls(machine) if c.startswith('compose up')]
        secrets_kept = _env(machine)['FERNET_SALT']

        (machine / 'pull-fails').unlink()
        resumed = _server(machine, release)

        assert resumed.returncode == 0, resumed.stderr
        assert 'https://inv.example.com' in resumed.stdout
        assert _env(machine)['FERNET_SALT'] == secrets_kept

    def test_images_already_on_the_machine_do_when_a_download_fails(
        self, machine: Path, release: Path
    ) -> None:
        """One image that fails must not stop the others from downloading."""
        (machine / 'pull-fails').touch()

        result = _server(machine, release)

        assert result.returncode == 0, result.stderr
        assert 'compose pull --ignore-pull-failures' in _calls(machine)

    def test_a_run_after_the_administrator_exists_asks_for_no_password(
        self, machine: Path, release: Path
    ) -> None:
        """The next run must not reset the account it made, nor ask for it."""
        (machine / 'proxy-fails').touch()
        assert _server(machine, release).returncode != 0
        (machine / 'proxy-fails').unlink()
        (machine / 'calls').write_text('', encoding='utf-8')

        resumed = _install(
            machine, release, 'vps', INVENTARI_ADMIN_PASSWORD='', INVENTARI_VERSION=''
        )

        assert resumed.returncode == 0, resumed.stderr
        assert not [c for c in _calls(machine) if 'create-admin' in c]
        assert 'compose up -d --pull never' in _calls(machine)


class TestItStopsBeforeChangingAnything:
    def test_without_a_terminal_a_missing_answer_names_the_option(
        self, machine: Path, release: Path
    ) -> None:
        result = _install(machine, release, 'vps')

        assert result.returncode != 0
        assert 'There is no terminal to ask on' in result.stderr
        assert not (machine.parent / 'opt-inventari').exists()

    def test_a_domain_that_does_not_resolve(self, machine: Path, release: Path) -> None:
        (machine / 'no-dns').touch()

        result = _server(machine, release)

        assert result.returncode != 0
        assert 'inv.example.com does not resolve' in result.stderr
        assert not (machine.parent / 'opt-inventari').exists()

    def test_a_password_the_backend_would_refuse(
        self, machine: Path, release: Path
    ) -> None:
        result = _server(machine, release, INVENTARI_ADMIN_PASSWORD='alllowercase1')

        assert result.returncode != 0
        assert 'needs an uppercase letter' in result.stderr
        assert not (machine.parent / 'opt-inventari').exists()

    def test_ports_another_program_holds(self, machine: Path, release: Path) -> None:
        (machine / 'ports').write_text('LISTEN 0 511 0.0.0.0:80 0.0.0.0:*\n')

        result = _server(machine, release)

        assert result.returncode != 0
        assert 'Ports 80 and 443 must be free' in result.stderr
        assert not (machine.parent / 'opt-inventari').exists()

    def test_a_copy_that_names_no_release(self, machine: Path, release: Path) -> None:
        result = _server(machine, release, INVENTARI_VERSION='')

        assert result.returncode != 0
        assert 'names no release' in result.stderr
        assert 'run the same command again' not in result.stderr

    def test_answers_a_stop_loses_are_not_promised_back(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'no-dns').touch()

        result = _server(machine, release)

        assert 'it continues from this step' not in result.stderr
        assert 'with the same answers: they are not saved yet' in result.stderr


class TestItChecksTheServerBeforeItAsks:
    """With no answer given and no terminal, a question would be what stops it."""

    @pytest.fixture(params=[('vps',), ('home',), ('home', '--local-ca')])
    def unanswered(
        self, request: pytest.FixtureRequest, machine: Path, release: Path
    ) -> Callable[[], str]:
        def run() -> str:
            result = _install(
                machine, release, *request.param, INVENTARI_ADMIN_PASSWORD=''
            )
            assert result.returncode != 0
            assert 'no terminal to ask' not in result.stderr
            assert result.stderr.endswith('Then run the same command again.\n')
            return result.stderr

        return run

    def test_the_ports(self, machine: Path, unanswered: Callable[[], str]) -> None:
        (machine / 'ports').write_text('LISTEN 0 511 0.0.0.0:80 0.0.0.0:*\n')

        assert 'Ports 80 and 443 must be free' in unanswered()

    def test_docker_that_does_not_answer(
        self, machine: Path, unanswered: Callable[[], str]
    ) -> None:
        (machine / 'docker-down').touch()

        assert 'its service does not answer' in unanswered()

    @pytest.mark.parametrize(
        'found, said',
        [('', 'Compose v2 is missing'), ('2.24.3', 'Compose 2.24.3 is older')],
    )
    def test_docker_compose(
        self, machine: Path, unanswered: Callable[[], str], found: str, said: str
    ) -> None:
        (machine / 'compose-version').write_text(found)

        stopped = unanswered()

        assert said in stopped
        assert 'get.docker.com' in stopped
        assert not [c for c in _calls(machine) if 'usermod' in c]

    def test_a_directory_with_something_else_in_it(
        self, machine: Path, unanswered: Callable[[], str]
    ) -> None:
        (machine.parent / 'opt-inventari').mkdir()
        (machine.parent / 'opt-inventari/notes').touch()

        assert 'holds no installation' in unanswered()


class TestTheComposeOfADistributionsDocker:
    def _advice(self, machine: Path, release: Path, packages: str) -> str:
        (machine / 'compose-version').write_text('')
        (machine / 'distribution-docker').touch()
        (machine / 'apt-packages').write_text(packages)
        return _install(machine, release, 'vps').stderr

    @pytest.mark.parametrize(
        'packages, package',
        [
            (
                'docker-compose-v2 2.40.3+ds1-0ubuntu1\ndocker-compose 1.29.2-6\n',
                'docker-compose-v2',
            ),
            ('docker-compose 2.26.1-4\n', 'docker-compose'),
        ],
    )
    def test_its_own_package_is_named(
        self, machine: Path, release: Path, packages: str, package: str
    ) -> None:
        """Docker's script would replace the Docker that is here."""
        said = self._advice(machine, release, packages)

        assert f'apt-get install {package}\n' in said
        assert 'get.docker.com' not in said

    @pytest.mark.parametrize('packages', ['docker-compose 1.29.2-3\n', ''])
    def test_dockers_own_script_where_none_is_new_enough(
        self, machine: Path, release: Path, packages: str
    ) -> None:
        said = self._advice(machine, release, packages)

        assert 'https://get.docker.com' in said
        assert 'replaces its packages' in said
        assert 'apt-get install' not in said


def _update(
    machine: Path, release: Path, to: str = _NEXT, *args: str
) -> subprocess.CompletedProcess[str]:
    return _install(
        machine,
        release,
        'update',
        *args,
        INVENTARI_VERSION=to,
        INVENTARI_ADMIN_PASSWORD='',
    )


@pytest.fixture
def installed(machine: Path, release: Path) -> Path:
    """A finished server install, with the record of its calls emptied."""
    result = _server(machine, release)
    assert result.returncode == 0, result.stderr
    (machine / 'calls').write_text('', encoding='utf-8')
    return machine


def _checked_out(machine: Path) -> str:
    return subprocess.run(
        [_GIT, 'describe', '--tags', '--exact-match'],
        cwd=machine.parent / 'opt-inventari',
        capture_output=True,
        text=True,
        check=True,
        env={**os.environ, 'GIT_CONFIG_GLOBAL': '/dev/null'},
    ).stdout.strip()


def _backups_set_aside(machine: Path) -> list[Path]:
    return sorted((machine.parent / 'opt-inventari/backups').glob('before-update-*'))


def _backups_taken(machine: Path) -> int:
    return sum('BACKUP_ONCE=true' in call for call in _calls(machine))


_RECREATE = 'compose up -d --force-recreate --pull never'
_MIGRATE = 'compose exec -T backend python manage.py db upgrade'


def _changed_services(machine: Path) -> list[str]:
    return [c for c in _calls(machine) if c.startswith('compose up') or c == _MIGRATE]


class TestAnUpdate:
    def test_it_moves_the_installation_to_the_installers_release(
        self, installed: Path, release: Path
    ) -> None:
        secrets_before = _env(installed)['FERNET_SALT']

        result = _update(installed, release)

        assert result.returncode == 0, result.stderr
        assert '/dev/tty' not in result.stderr
        assert _checked_out(installed) == f'v{_NEXT}'
        assert _env(installed)['INVENTARI_VERSION'] == _NEXT
        assert _env(installed)['FERNET_SALT'] == secrets_before
        assert 'https://inv.example.com' in result.stdout
        assert f'updated from {_version()}' in result.stdout
        assert result.stdout.endswith(_WHERE_TO_WRITE)
        assert not (installed.parent / 'opt-inventari/.inventari-update').exists()

    def test_the_images_and_the_backup_come_before_any_service_changes(
        self, installed: Path, release: Path
    ) -> None:
        _update(installed, release)
        calls = _calls(installed)

        pulled = calls.index('compose pull --ignore-pull-failures')
        backup = next(i for i, c in enumerate(calls) if 'BACKUP_ONCE=true' in c)
        recreated = calls.index(_RECREATE)
        assert pulled < backup < recreated < calls.index(_MIGRATE)
        assert not [c for c in calls[:recreated] if c.startswith('compose up')]

    def test_the_backup_is_set_aside_and_named(
        self, installed: Path, release: Path
    ) -> None:
        """db-backup keeps only the newest run in last/, and backs up at start."""
        result = _update(installed, release)

        (aside,) = _backups_set_aside(installed)
        assert (aside / 'dump').read_text() == f'INVENTARI_VERSION={_NEXT}\n'
        assert str(aside) in result.stdout

    def test_settings_the_example_has_and_env_lacks_are_listed(
        self, installed: Path, release: Path
    ) -> None:
        result = _update(installed, release)

        assert 'SETTING_OF_99_0_0' in result.stdout
        assert 'DB_APP_PASSWORD' not in result.stdout

    def test_run_again_it_changes_nothing_and_says_so(
        self, installed: Path, release: Path
    ) -> None:
        _update(installed, release)
        (installed / 'calls').write_text('', encoding='utf-8')

        again = _update(installed, release)

        assert again.returncode == 0, again.stderr
        assert 'Nothing was changed' in again.stdout
        assert _calls(installed) == []

    def test_an_install_line_of_a_later_release_names_the_update(
        self, installed: Path, release: Path
    ) -> None:
        result = _server(installed, release, INVENTARI_VERSION=_NEXT)

        assert result.returncode == 0, result.stderr
        assert 'sh -s -- update' in result.stdout


class TestAnUpdateThatStops:
    def test_at_a_variable_the_new_release_requires_and_continues_once_set(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'required').write_text('NEW_SECRET')

        stopped = _update(installed, release)

        assert stopped.returncode != 0
        assert 'required variable NEW_SECRET' in stopped.stderr
        assert 'run the same command again' in stopped.stderr
        assert _changed_services(installed) == []
        assert _env(installed)['INVENTARI_VERSION'] == _version()

        too_soon = _update(installed, release)

        assert too_soon.returncode != 0
        assert 'required variable NEW_SECRET' in too_soon.stderr
        assert 'run the same command again' in too_soon.stderr
        assert 'is not running' not in too_soon.stderr
        assert _changed_services(installed) == []

        with (installed.parent / 'opt-inventari/.env').open('a') as env_file:
            env_file.write('NEW_SECRET=set\n')
        resumed = _update(installed, release)

        assert resumed.returncode == 0, resumed.stderr
        assert f'updated from {_version()}' in resumed.stdout

    def test_at_images_not_there_yet_with_no_service_changed(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'pull-fails').touch()
        (installed / 'no-local-images').touch()

        stopped = _update(installed, release)

        assert stopped.returncode != 0
        assert 'could not be downloaded' in stopped.stderr
        assert _changed_services(installed) == []

        (installed / 'pull-fails').unlink()
        resumed = _update(installed, release)

        assert resumed.returncode == 0, resumed.stderr
        assert f'updated from {_version()}' in resumed.stdout
        assert _backups_taken(installed) == 1

    def test_at_a_file_changed_by_hand_leaving_nothing_behind(
        self, installed: Path, release: Path
    ) -> None:
        """A run that could not touch the files must not look half done."""
        directory = installed.parent / 'opt-inventari'
        example = directory / '.env.production.example'
        released = example.read_text()
        example.write_text(released + 'MINE=1\n')

        stopped = _update(installed, release)

        assert stopped.returncode != 0
        assert 'could not be checked out' in stopped.stderr
        assert not (directory / '.inventari-update').exists()
        assert _changed_services(installed) == []

        example.write_text(released)
        resumed = _update(installed, release)

        assert resumed.returncode == 0, resumed.stderr

    def test_at_a_backup_that_fails_with_no_service_changed(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'backup-fails').touch()

        stopped = _update(installed, release)

        assert stopped.returncode != 0
        assert 'backup could not be taken' in stopped.stderr
        assert _changed_services(installed) == []

    def test_at_a_failed_migration_it_names_the_way_back(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'migration-fails').touch()

        stopped = _update(installed, release)

        assert stopped.returncode != 0
        (aside,) = _backups_set_aside(installed)
        assert 'When an update fails' in stopped.stderr
        assert f'FROM={aside.name}' in stopped.stderr
        assert _version() in stopped.stderr

    @pytest.mark.parametrize('backend_answers', [True, False])
    def test_resumed_after_the_recreate_it_keeps_the_backup_from_before(
        self, installed: Path, release: Path, backend_answers: bool
    ) -> None:
        """A second backup would be of the database the new release touched."""
        (installed / 'migration-fails').touch()
        _update(installed, release)
        (aside,) = _backups_set_aside(installed)
        (installed / 'migration-fails').unlink()
        if not backend_answers:
            (installed / 'backend-down').touch()

        resumed = _update(installed, release)

        assert resumed.returncode == 0, resumed.stderr
        assert _backups_taken(installed) == 1
        assert str(aside) in resumed.stdout
        assert f'updated from {_version()}' in resumed.stdout

    def test_a_later_release_that_repairs_it_keeps_the_backup_too(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'migration-fails').touch()
        _update(installed, release)
        (installed / 'migration-fails').unlink()
        (installed / 'backend-down').touch()

        repaired = _update(installed, release, _AFTER_NEXT)

        assert repaired.returncode == 0, repaired.stderr
        assert _checked_out(installed) == f'v{_AFTER_NEXT}'
        assert _backups_taken(installed) == 1
        assert f'updated from {_version()}' in repaired.stdout

    def test_after_going_back_by_hand_it_takes_a_new_backup(
        self, installed: Path, release: Path
    ) -> None:
        """The installation has been in use since: the old copy is behind it."""
        (installed / 'migration-fails').touch()
        _update(installed, release)
        (installed / 'migration-fails').unlink()
        env_file = installed.parent / 'opt-inventari/.env'
        env_file.write_text(
            env_file.read_text().replace(
                f'INVENTARI_VERSION={_NEXT}', f'INVENTARI_VERSION={_version()}'
            )
        )

        again = _update(installed, release)

        assert again.returncode == 0, again.stderr
        assert _backups_taken(installed) == 2

    def test_after_going_back_the_old_releases_installer_changes_nothing(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'migration-fails').touch()
        _update(installed, release)
        env_file = installed.parent / 'opt-inventari/.env'
        env_file.write_text(
            env_file.read_text().replace(
                f'INVENTARI_VERSION={_NEXT}', f'INVENTARI_VERSION={_version()}'
            )
        )
        (installed / 'calls').write_text('', encoding='utf-8')

        again = _update(installed, release, _version())

        assert again.returncode == 0, again.stderr
        assert 'Nothing was changed' in again.stdout
        assert _calls(installed) == []

    def test_finished_by_hand_the_next_release_takes_a_new_backup(
        self, installed: Path, release: Path
    ) -> None:
        (installed / 'migration-fails').touch()
        _update(installed, release)
        (installed / 'migration-fails').unlink()

        later = _update(installed, release, _AFTER_NEXT)

        assert later.returncode == 0, later.stderr
        assert _backups_taken(installed) == 2
        assert f'updated from {_NEXT}' in later.stdout


class TestAnUpdateWithOutsideModules:
    """Their screens are built on the machine, for the release it moves to."""

    @pytest.fixture
    def with_modules(self, installed: Path) -> Path:
        env_file = installed.parent / 'opt-inventari/.env'
        env_file.write_text(
            env_file.read_text(encoding='utf-8').replace(
                'docker-compose.images.yml',
                'docker-compose.images.yml:docker-compose.modules.yml',
            ),
            encoding='utf-8',
        )
        return installed

    def test_the_screens_are_built_before_any_service_changes(
        self, with_modules: Path, release: Path
    ) -> None:
        result = _update(with_modules, release)
        calls = _calls(with_modules)

        assert result.returncode == 0, result.stderr
        memory = calls.index('module.sh memory')
        rebuild = calls.index('module.sh rebuild')
        backup = next(i for i, c in enumerate(calls) if 'BACKUP_ONCE' in c)
        assert memory < calls.index('compose pull --ignore-pull-failures')
        assert rebuild < backup

    def test_a_module_left_out_is_named_again_at_the_end(
        self, with_modules: Path, release: Path
    ) -> None:
        left_out = with_modules.parent / 'opt-inventari/.inventari-left-out'
        left_out.write_text('jars\n', encoding='utf-8')

        result = _update(with_modules, release)

        assert result.returncode == 0, result.stderr
        closing = result.stdout.split('is running at', 1)[1]
        assert '\n    jars\n' in closing
        assert 'module.sh upgrade' in closing

    def test_screens_that_do_not_build_leave_the_services_as_they_were(
        self, with_modules: Path, release: Path
    ) -> None:
        (with_modules / 'module-rebuild-fails').write_text('', encoding='utf-8')

        result = _update(with_modules, release)

        assert result.returncode == 1
        assert 'no service was changed' in result.stderr
        assert not [c for c in _calls(with_modules) if '--force-recreate' in c]

    def test_short_memory_stops_it_before_anything_changes(
        self, with_modules: Path, release: Path
    ) -> None:
        (with_modules / 'module-memory-fails').write_text('', encoding='utf-8')

        result = _update(with_modules, release)

        assert result.returncode == 1
        assert _env(with_modules)['INVENTARI_VERSION'] == _version()

    def test_a_release_with_a_module_of_the_same_name_is_refused_first(
        self, with_modules: Path, release: Path
    ) -> None:
        own = with_modules.parent / 'opt-inventari/backend/app/modules/drive'
        own.mkdir(parents=True)
        (own / 'manifest.json').write_text('{"own": true}\n', encoding='utf-8')

        result = _update(with_modules, release)

        assert result.returncode == 1
        assert 'module.sh uninstall drive' in result.stderr
        assert _env(with_modules)['INVENTARI_VERSION'] == _version()
        assert (own / 'manifest.json').read_text() == '{"own": true}\n'

    def test_without_them_an_update_asks_and_builds_nothing(
        self, installed: Path, release: Path
    ) -> None:
        result = _update(installed, release)

        assert result.returncode == 0, result.stderr
        assert not [c for c in _calls(installed) if c.startswith('module.sh')]


class TestWhatAnUpdateRefuses:
    def _refused(self, machine: Path, result: subprocess.CompletedProcess[str]) -> str:
        assert result.returncode != 0
        assert _changed_services(machine) == []
        assert _backups_taken(machine) == 0
        return result.stderr

    def test_a_machine_with_no_installation(self, machine: Path, release: Path) -> None:
        said = self._refused(machine, _update(machine, release))

        assert 'holds no installation' in said
        assert not (machine.parent / 'opt-inventari').exists()

    def test_an_installation_that_builds_from_source(
        self, installed: Path, release: Path
    ) -> None:
        env_file = installed.parent / 'opt-inventari/.env'
        env_file.write_text(re.sub(r'(?m)^COMPOSE_FILE=.*\n', '', env_file.read_text()))

        said = self._refused(installed, _update(installed, release))

        assert 'builds from source' in said
        assert _checked_out(installed) == f'v{_version()}'

    def test_an_installer_older_than_the_installation(
        self, installed: Path, release: Path
    ) -> None:
        said = self._refused(installed, _update(installed, release, '0.0.1'))

        assert 'only moves forward' in said

    def test_an_installation_that_never_started_its_proxy(
        self, installed: Path, release: Path
    ) -> None:
        """Recreating it would publish an installation that may have no account."""
        (installed / 'running').write_text('db\nbackend\nfrontend\n')

        said = self._refused(installed, _update(installed, release))

        assert 'is not running' in said
        assert _checked_out(installed) == f'v{_version()}'

    def test_an_option_that_belongs_to_an_install(
        self, installed: Path, release: Path
    ) -> None:
        result = _update(installed, release, _NEXT, '--domain', 'other.example.com')

        assert result.returncode == 2
        assert _calls(installed) == []


class TestAtHome:
    def test_through_tailscale_the_address_is_the_machines_tailnet_name(
        self, machine: Path, release: Path
    ) -> None:
        result = _install(
            machine, release, 'home', '--admin-email', 'admin@example.com'
        )

        assert result.returncode == 0, result.stderr
        assert 'https://box.tail1234.ts.net' in result.stdout
        values = _env(machine)
        assert values['DOMAIN'] == 'box.tail1234.ts.net'
        assert values['COMPOSE_FILE'].split(':')[-1] == 'docker-compose.tailscale.yml'

    def test_a_signed_out_machine_is_signed_in_first(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'tailscale.json').write_text(_TAILNET_STATUS % 'NeedsLogin')

        result = _install(
            machine, release, 'home', '--admin-email', 'admin@example.com'
        )

        assert result.returncode == 0, result.stderr
        calls = _calls(machine)
        sign_in = calls.index('tailscale up')
        assert sign_in < calls.index('compose up -d --pull never --scale caddy=0')

    def test_with_the_local_authority_the_root_certificate_is_left_to_share(
        self, machine: Path, release: Path
    ) -> None:
        result = _install(
            machine,
            release,
            'home',
            '--local-ca',
            '--name',
            'inventari.home.arpa',
            '--admin-email',
            'admin@example.com',
        )

        assert result.returncode == 0, result.stderr
        assert (machine.parent / 'opt-inventari/inventari-root.crt').is_file()
        assert 'inventari-root.crt' in result.stdout
        values = _env(machine)
        assert values['DOMAIN'] == 'inventari.home.arpa'
        assert 'tailscale' not in values['COMPOSE_FILE']
        assert not [c for c in _calls(machine) if c.startswith('tailscale')]

    def test_a_local_name_no_local_authority_can_certify_is_refused(
        self, machine: Path, release: Path
    ) -> None:
        result = _install(
            machine,
            release,
            'home',
            '--local-ca',
            '--name',
            'inventari',
            '--admin-email',
            'admin@example.com',
        )

        assert result.returncode != 0
        assert '.home.arpa, .local or .internal' in result.stderr


class TestALocalName:
    """Without a responder on the machine, nothing announces a ``.local`` name."""

    _MISSING = 'Nothing on this computer announces box.local'
    _COMMAND = 'sudo apt-get install avahi-daemon'

    def _home(
        self, machine: Path, release: Path, name: str = 'box.local'
    ) -> subprocess.CompletedProcess[str]:
        return _install(
            machine,
            release,
            'home',
            '--local-ca',
            '--name',
            name,
            '--admin-email',
            'admin@example.com',
        )

    def _at_a_terminal(
        self, machine: Path, release: Path, typed: str
    ) -> tuple[int, str]:
        """Install with a terminal to ask on, everything typed ahead."""
        controller, terminal = pty.openpty()
        os.write(controller, typed.encode())
        shown = bytearray()
        with subprocess.Popen(
            [_SH, str(_INSTALLER), 'home', '--local-ca'],
            env=_environment(machine, release),
            stdin=subprocess.DEVNULL,
            stdout=terminal,
            stderr=terminal,
            start_new_session=True,
            preexec_fn=lambda: fcntl.ioctl(1, termios.TIOCSCTTY, 0),
        ) as process:
            os.close(terminal)
            # The read fails once the last holder of the terminal is gone.
            with contextlib.suppress(OSError):
                while chunk := os.read(controller, 4096):
                    shown += chunk
            code = process.wait(timeout=120)
        os.close(controller)
        return code, shown.decode().replace('\r\n', '\n')

    def test_without_a_terminal_it_names_the_command_and_installs_nothing(
        self, machine: Path, release: Path
    ) -> None:
        result = self._home(machine, release)

        assert result.returncode == 0, result.stderr
        assert self._MISSING in result.stderr
        # Said again where the reader looks last.
        closing = result.stdout.split('is running at', 1)[1]
        assert self._MISSING in closing
        assert self._COMMAND in closing
        assert not [c for c in _calls(machine) if c.startswith('apt-get')]

    def test_enter_takes_the_computers_name_and_installs_the_responder(
        self, machine: Path, release: Path
    ) -> None:
        code, shown = self._at_a_terminal(machine, release, '\nadmin@example.com\n\n')

        assert code == 0, shown
        assert 'Name [box.local]: ' in shown
        assert self._MISSING in shown
        installs = [c for c in _calls(machine) if c.startswith('apt-get install')]
        assert installs == ['apt-get install -y -qq avahi-daemon']
        assert self._MISSING not in shown.split('is running at', 1)[1]

    def test_a_no_goes_on_and_repeats_the_command_at_the_end(
        self, machine: Path, release: Path
    ) -> None:
        code, shown = self._at_a_terminal(machine, release, '\nadmin@example.com\nn\n')

        assert code == 0, shown
        assert not [c for c in _calls(machine) if c.startswith('apt-get')]
        assert self._COMMAND in shown.split('is running at', 1)[1]

    def test_an_install_that_fails_stops_before_anything_else(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'apt-fails').touch()

        code, shown = self._at_a_terminal(machine, release, '\nadmin@example.com\n\n')

        assert code != 0
        assert 'Avahi could not be installed' in shown
        assert not (machine.parent / 'opt-inventari').exists()

    def test_a_responder_that_runs_is_enough(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'mdns').write_text('UNCONN 0 0 0.0.0.0:5353 0.0.0.0:*\n')

        result = self._home(machine, release, 'Box.local')

        assert result.returncode == 0, result.stderr
        assert 'announces' not in result.stdout + result.stderr

    def test_a_browser_looking_for_devices_is_not_a_responder(
        self, machine: Path, release: Path
    ) -> None:
        (machine / 'mdns').write_text('UNCONN 0 0 224.0.0.251:5353 0.0.0.0:*\n')

        assert self._MISSING in self._home(machine, release).stdout

    def test_another_name_than_the_computers_is_said_to_lead_nowhere(
        self, machine: Path, release: Path
    ) -> None:
        """A responder announces the computer's own name and no other."""
        result = self._home(machine, release, 'inventari.local')

        assert result.returncode == 0, result.stderr
        assert 'goes by box.local on the home network' in result.stdout
        assert self._COMMAND not in result.stdout

    def test_a_name_the_router_answers_needs_no_responder(
        self, machine: Path, release: Path
    ) -> None:
        result = self._home(machine, release, 'inventari.home.arpa')

        assert result.returncode == 0, result.stderr
        assert 'announces' not in result.stdout + result.stderr

    def test_a_finished_installation_says_it_too(
        self, machine: Path, release: Path
    ) -> None:
        self._home(machine, release)

        again = self._home(machine, release)

        assert 'Nothing was changed' in again.stdout
        assert self._COMMAND in again.stdout


class TestTheTailscaleFile:
    def test_caddy_reaches_the_daemon_through_its_socket_directory(self) -> None:
        overlay = yaml.safe_load(
            (_REPO_ROOT / 'docker-compose.tailscale.yml').read_text(encoding='utf-8')
        )

        assert overlay['services']['caddy']['volumes'] == [
            '/var/run/tailscale:/var/run/tailscale:ro'
        ]


class TestTheReleaseCarriesTheInstaller:
    def test_the_workflow_writes_the_release_into_the_published_copy(
        self, tmp_path: Path
    ) -> None:
        """The installer of a release installs that release."""
        workflow = yaml.safe_load(
            (_REPO_ROOT / '.github/workflows/release-installer.yml').read_text(
                encoding='utf-8'
            )
        )
        steps = workflow['jobs']['installer']['steps']
        write = next(s for s in steps if s.get('name', '').startswith('Write'))
        (tmp_path / 'scripts').mkdir()
        shutil.copy(_INSTALLER, tmp_path / 'scripts/install.sh')

        subprocess.run(
            [_BASH, '-e', '-c', write['run']],
            cwd=tmp_path,
            env={**os.environ, 'TAG': 'v9.8.7'},
            check=True,
        )

        published = (tmp_path / 'install.sh').read_text(encoding='utf-8')
        assert re.search(r'^published_release="9\.8\.7"$', published, re.M)
        upload = next(s for s in steps if s.get('name', '').startswith('Attach'))
        assert 'gh release upload "$TAG" install.sh' in upload['run']


class TestTheGuidesOpenWithTheLine:
    @pytest.mark.parametrize(
        'guide, mode', [('QUICK_DEPLOY.md', 'vps'), ('docs/HOME_INSTALL.md', 'home')]
    )
    def test_the_first_command_is_the_installer(self, guide: str, mode: str) -> None:
        text = (_REPO_ROOT / guide).read_text(encoding='utf-8')
        first_block = re.search(r'```(?:bash|sh)\n(.*?)```', text, flags=re.S)

        assert first_block is not None
        assert first_block.group(1).strip() == _ONE_LINE.format(mode=mode)

    @pytest.mark.parametrize('guide', ['QUICK_DEPLOY.md', 'docs/HOME_INSTALL.md'])
    def test_the_guide_has_no_fork_and_no_compose_file_flag(self, guide: str) -> None:
        text = (_REPO_ROOT / guide).read_text(encoding='utf-8')

        assert '-f docker-compose' not in text
        assert 'Choose one' not in text

    def test_the_line_is_the_one_the_installer_describes(self) -> None:
        header = _INSTALLER.read_text(encoding='utf-8')

        for mode in ('vps', 'home', 'home --local-ca', 'update'):
            assert f'#   {_ONE_LINE.format(mode=mode)}' in header


class TestTheGuidesUpdateWithOneLine:
    def test_quick_deploy_updates_with_the_installer(self) -> None:
        text = (_REPO_ROOT / 'QUICK_DEPLOY.md').read_text(encoding='utf-8')
        updating = text.split('\n## Updating', 1)[1].split('\n## ', 1)[0]
        first_block = re.search(r'```(?:bash|sh)\n(.*?)```', updating, flags=re.S)

        assert first_block is not None
        assert first_block.group(1).strip() == _ONE_LINE.format(mode='update')


class TestTheHomeGuideExplainsHttpsFirst:
    @pytest.fixture(scope='class')
    def guide(self) -> str:
        return (_REPO_ROOT / 'docs/HOME_INSTALL.md').read_text(encoding='utf-8')

    def test_why_https_comes_before_the_phones_are_set_up(self, guide: str) -> None:
        why = guide.index('## Why HTTPS, even at home')
        phones = guide.index('## The phones')

        assert why < phones

    def test_it_quotes_what_the_scanner_says_without_it(self, guide: str) -> None:
        """The reader recognises the message on the screen."""
        scan = (_REPO_ROOT / 'frontend/src/i18n/locales/en/scan.json').read_text(
            encoding='utf-8'
        )
        said = re.search(r'"errorInsecureContext": "([^"]+)"', scan)

        assert said is not None
        assert said.group(1) in ' '.join(guide.split())

    def test_the_sign_in_is_named_alongside_the_camera(self, guide: str) -> None:
        section = guide.split('## Why HTTPS, even at home', 1)[1].split('\n## ', 1)[0]

        assert 'camera' in section
        assert 'reload' in section
        assert 'works either way' not in guide

    def test_the_local_authority_is_an_option_below_the_main_line(
        self, guide: str
    ) -> None:
        main_line = guide.index(_ONE_LINE.format(mode='home'))
        local = guide.index(_ONE_LINE.format(mode='home --local-ca'))

        assert main_line < local
