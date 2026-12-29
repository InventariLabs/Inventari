"""
Community module packaging — install and uninstall logic.

Copies a package's ``backend/`` and ``frontend/`` trees into the tree, AST-validates
the backend and rolls the copy back if it fails. Installed modules are tracked in
backend/data/community_modules.json (deployment state, outside the tracked tree).
"""

import json
import os
import shutil
import subprocess
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, TypedDict

from rich.console import Console
from rich.markup import escape

from app.core.operator_error import OperatorError
from app.core.version import check_min_version

from ._module_meta import (
    _VALID_NAME_RE,
    BACKEND_MODULES_DIR,
    FRONTEND_MODULES_DIR,
    ModuleYaml,
    TrackingEntry,  # re-exported for backward compatibility
    _get_reserved_module_names,
    _load_tracking,
    _parse_module_yaml,
    _reserved_name_refusal,
    _run_ast_validation,
    _save_tracking,
    _unmet_requirements,
    compose_command,
    deployment_steps,
    module_tree_permissions_command,
    run_by_module_script,
    uses_production_compose,
    uses_published_images,
)
from ._module_scaffold import (
    scaffold_community_module,  # noqa: F401  — re-exported for backward compatibility
)
from ._module_signing import package_walk
from ._module_upgrade import _check_upgrade_guards

if TYPE_CHECKING:
    from ._module_signing import SignatureVerification

console = Console()


# ---------------------------------------------------------------------------
# Source resolution (local path or git URL)
# ---------------------------------------------------------------------------


def _is_git_source(source: str) -> bool:
    return source.endswith('.git') or source.startswith(('https://', 'git@', 'http://'))


def _reject_option_like(value: str, label: str) -> None:
    """Refuse a value git would read as a flag.

    The input has to be screened: ``git checkout --detach -- <rev>`` would read the
    rev as a path, so ``--`` cannot guard it.
    """
    if value.startswith('-'):
        raise OperatorError(f'{label} may not start with "-": {value!r}')


def _clone_at_rev(source: str, rev: str, tmp: Path) -> None:
    """Clone *source* into *tmp* and check out exactly *rev*.

    Falls back from a shallow clone to a full one plus checkout, the only way to
    reach a bare commit SHA on servers that refuse to serve arbitrary objects.
    """
    _reject_option_like(rev, 'Revision')
    _reject_option_like(source, 'Source')

    shallow = subprocess.run(
        ['git', 'clone', '--depth=1', '--branch', rev, '--', source, str(tmp)],
        capture_output=True,
        text=True,
    )
    if shallow.returncode == 0:
        return

    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True, exist_ok=True)
    full = subprocess.run(
        ['git', 'clone', '--', source, str(tmp)], capture_output=True, text=True
    )
    if full.returncode != 0:
        raise OperatorError(f'git clone failed:\n{full.stderr}')

    checkout = subprocess.run(
        ['git', '-C', str(tmp), 'checkout', '--detach', rev],
        capture_output=True,
        text=True,
    )
    if checkout.returncode != 0:
        # Not git's stderr: for an unknown rev it complains about a path argument.
        raise OperatorError(
            f'Revision {rev!r} not found in {source}. '
            f'Check what the remote offers: git ls-remote --tags {source}'
        )


def resolve_source(
    source: str, rev: str | None = None
) -> tuple[Path, bool, str | None]:
    """Resolve *source* (a local directory or a git URL) to a local Path.

    Returns (path, is_tmp, commit): the caller cleans up when is_tmp, and commit is
    the checked-out SHA (``None`` for a directory).

    A git source requires *rev*: a default branch moves, so two installs could
    differ and neither could be audited.
    """
    if _is_git_source(source):
        if not rev:
            raise OperatorError(
                'Installing from git requires a pinned revision: pass --rev <tag|commit>. '
                'Without it the installed code depends on when you ran the command.'
            )
        tmp = Path(tempfile.mkdtemp(prefix='inventari_module_'))
        console.print(f'[blue]Cloning {source} at {rev}...[/]')
        try:
            _clone_at_rev(source, rev, tmp)
        except ValueError:
            shutil.rmtree(tmp, ignore_errors=True)
            raise
        commit = subprocess.run(
            ['git', '-C', str(tmp), 'rev-parse', 'HEAD'],
            capture_output=True,
            text=True,
        ).stdout.strip()
        return tmp, True, commit or None

    local = Path(source).expanduser().resolve()
    if not local.exists() or not local.is_dir():
        raise OperatorError(
            f'Source path does not exist or is not a directory: {source}'
        )
    return local, False, None


# ---------------------------------------------------------------------------
# Install
# ---------------------------------------------------------------------------


def install_module(
    source: str,
    rev: str | None = None,
    *,
    signature_file: Path | None = None,
    allow_unsigned: bool = False,
    expect_commit: str | None = None,
) -> None:
    """Install a community module from *source* (local path or git URL)."""
    _refuse_outside_the_module_script('install')
    source_dir, is_tmp, commit = resolve_source(source, rev)
    try:
        _refuse_a_moved_revision(rev, commit, expect_commit)
        _do_install(
            source_dir,
            original_source=source,
            source_rev=rev,
            source_commit=commit,
            signature_file=signature_file,
            allow_unsigned=allow_unsigned,
        )
    finally:
        if is_tmp:
            shutil.rmtree(source_dir, ignore_errors=True)


def _refuse_outside_the_module_script(command: str) -> None:
    """On the published images, leave a module change to ``scripts/module.sh``.

    The screens there are compiled into the frontend image. A change made by this
    command alone would leave them as they were.
    """
    if not uses_published_images() or run_by_module_script():
        return
    console.print(
        "[red]✗ This installation runs the published images, where a module's "
        'screens are rebuilt by a script on the machine itself. In the '
        "installation's directory, run:[/]"
    )
    what = '<name>' if command == 'uninstall' else '<address> --rev <version>'
    console.print(f'  sh scripts/module.sh {command} {what}', soft_wrap=True)
    raise SystemExit(1)


def _refuse_a_moved_revision(
    rev: str | None, commit: str | None, expected: str | None
) -> None:
    """Refuse a revision that names another commit than the one checked before."""
    if not expected or commit == expected:
        return
    console.print(
        f'[red]✗ {rev} points at another commit than when the package was checked. '
        'Run the command again.[/]'
    )
    raise SystemExit(1)


# ---------------------------------------------------------------------------
# Stage: every refusal, and the screens to build, before anything changes
# ---------------------------------------------------------------------------


def stage_module(
    source: str,
    rev: str | None,
    into: Path,
    *,
    signature_file: Path | None = None,
    allow_unsigned: bool = False,
    upgrade: bool = False,
    force: bool = False,
) -> None:
    """Check a package as an install or upgrade would, and lay its screens out.

    Writes the module's ``name``, the checked-out ``commit`` and, for a package
    that has them, ``screens/`` under *into*. The module trees stay as they are.
    """
    source_dir, is_tmp, commit = resolve_source(source, rev)
    try:
        _do_stage(
            source_dir,
            into,
            signature_file=signature_file,
            allow_unsigned=allow_unsigned,
            upgrade=upgrade,
            force=force,
        )
        (into / 'commit').write_text(commit or '', encoding='utf-8')
    finally:
        if is_tmp:
            shutil.rmtree(source_dir, ignore_errors=True)


def _do_stage(
    source_dir: Path,
    into: Path,
    *,
    signature_file: Path | None,
    allow_unsigned: bool,
    upgrade: bool,
    force: bool,
) -> None:
    try:
        meta = _parse_module_yaml(source_dir)
    except ValueError as exc:
        console.print(f'[red]✗ Invalid module.yaml: {exc}[/]')
        raise SystemExit(1) from exc
    name = meta['name']

    _verify_package_signature(
        source_dir,
        meta,
        signature_file=signature_file,
        allow_unsigned=allow_unsigned,
    )
    if upgrade:
        _check_upgrade_guards(meta, name, source_dir, force=force)
    else:
        _check_install_guards(meta, name, source_dir)

    with tempfile.TemporaryDirectory(prefix='inventari_stage_') as scratch:
        backend = stage_package_backend(source_dir, Path(scratch))
        if backend is not None:
            try:
                _validate_copied_backend(backend)
            except RuntimeError as exc:
                console.print(f'[red]✗ {exc}[/]')
                raise SystemExit(1) from exc

    if meta['components'].get('frontend', True):
        walked, _dropped = package_walk(source_dir, meta)
        _copy_component(source_dir, walked, 'frontend', into / 'screens' / name)
    (into / 'name').write_text(name, encoding='utf-8')


def _check_install_guards(
    meta: ModuleYaml, name: str, source_dir: Path
) -> dict[str, TrackingEntry]:
    """Refuse the install before a single file is copied.

    Returns the tracking file, which the caller updates once the copy lands.
    """
    # 1b. Guard: platform version compatibility
    version_error = check_min_version(meta['inventari_min_version'])
    if version_error:
        console.print(f"[red]✗ Module '{name}' {version_error}.[/]")
        raise SystemExit(1)

    # 2. Guard: reserved names
    refusal = _reserved_name_refusal(name)
    if refusal is not None:
        console.print(f'[red]✗ {refusal}[/]')
        raise SystemExit(1)

    # 3. Guard: path traversal
    if not _VALID_NAME_RE.match(name):
        console.print(f'[red]✗ Module name {name!r} is not safe.[/]')
        raise SystemExit(1)

    # 4. Guard: already installed
    tracking = _load_tracking()
    if name in tracking:
        console.print(
            f"[red]✗ Module '{name}' is already installed (v{tracking[name]['version']}).[/]"
        )
        # Not uninstall and reinstall: with --drop-data that drops the module's
        # tables, while the upgrade keeps them.
        console.print(
            f'[red]  To move to another version: [bold]module upgrade <source>[/bold] '
            f'(keeps the data). To remove it: [bold]module uninstall {name}[/bold].[/]'
        )
        raise SystemExit(1)

    # 5. Guard: in-tree collision, on either side. An existing directory is the
    # core's or an untracked leftover, and must not be overwritten.
    if (BACKEND_MODULES_DIR / name).exists():
        console.print(
            f'[red]✗ Directory backend/app/modules/{name} already exists and is not tracked '
            f'as a community module. Aborting to avoid overwriting unexpected data.[/]'
        )
        raise SystemExit(1)
    if (FRONTEND_MODULES_DIR / name).exists():
        console.print(
            f'[red]✗ Directory frontend/src/modules/{name} already exists and is not tracked '
            f'as a community module. Aborting to avoid overwriting unexpected data.[/]'
        )
        raise SystemExit(1)

    # 6. Dependency check
    for dep in _unmet_requirements(meta['requires'], tracking, BACKEND_MODULES_DIR):
        console.print(f"[red]✗ Required module '{dep}' is not installed.[/]")
        raise SystemExit(1)

    # 7. Validate source directories exist
    components = (
        (meta['components'].get('backend', True), 'backend'),
        (meta['components'].get('frontend', True), 'frontend'),
    )
    for declared, component in components:
        if declared and not (source_dir / component).exists():
            console.print(
                f'[red]✗ module.yaml declares {component}=true but no '
                f'{component}/ directory found.[/]'
            )
            raise SystemExit(1)

    return tracking


def _merge_yaml_metadata_into_manifest(dest_backend: Path, meta: ModuleYaml) -> None:
    """Write module.yaml's identity fields into the copied manifest.json.

    The registry reads only manifest.json, while authors are told to edit these
    fields in module.yaml. module.yaml wins where it says something ('unknown' is
    the parser's placeholder for an absent author).
    """
    manifest_path = dest_backend / 'manifest.json'
    if not manifest_path.exists():
        return
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    author = meta.get('author', '')
    if author and author != 'unknown':
        manifest['author'] = author
    if meta.get('description'):
        manifest['description'] = meta['description']
    if meta.get('license'):
        manifest['license'] = meta['license']
    if meta.get('homepage'):
        manifest['homepage'] = meta['homepage']
    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')


def _validate_copied_backend(dest_backend: Path) -> None:
    """Run AST safety validation on the copied files.

    Call only after the copy is recorded, so that a failure is rolled back.
    """
    console.print('  Running AST safety validation...')
    violations = _run_ast_validation(dest_backend)
    if violations:
        console.print('[red]✗ Safety validation failed:[/]')
        for v in violations:
            console.print(f'    [red]- {v}[/]')
        raise RuntimeError('Safety validation failed')

    # Discovery would reject this at the next start, after "installed successfully";
    # refuse while the files can still be rolled back.
    from app.cli.module_validator import validate_importable

    console.print('  Importing the backend package...')
    unimportable = validate_importable([dest_backend])
    if unimportable:
        console.print('[red]✗ The backend package cannot be imported:[/]')
        for failure in unimportable:
            console.print(f'    - {failure}', style='red', markup=False)
        raise RuntimeError('the backend package cannot be imported')

    console.print('  [green]✓ Backend validation passed.[/]')

    # Deprecated methods work until their removal release, so they only warn, with
    # the same lines as `module validate`.
    from app.cli.module_validator import (
        validate_deprecated_core_api,
        validate_manifest_icon,
        validate_permission_actions,
    )

    for finding in validate_deprecated_core_api(dest_backend):
        console.print(f'  [yellow]![/] {finding}')

    # An unlisted icon only warns: it is drawn as a generic package.
    for finding in validate_manifest_icon(dest_backend):
        console.print(f'  [yellow]![/] {finding}')

    # An unknown permission action only warns: the key works, but renaming it later
    # needs a migration over every organization's roles.
    for finding in validate_permission_actions(dest_backend):
        console.print(f'  [yellow]![/] {finding}')


def _refuse_unwritable_module_trees(*, backend: bool, frontend: bool) -> None:
    """Stop before copying when a mounted module tree is not writable.

    Production mounts the trees from the deployment checkout, owned by whoever
    cloned it (``root`` included), while the installer runs as ``appuser``; the
    refusal names the remedy. A missing frontend tree is not checked: it is a
    supported backend-only install, with its own warning.
    """
    trees = [BACKEND_MODULES_DIR] if backend else []
    if frontend and FRONTEND_MODULES_DIR.exists():
        trees.append(FRONTEND_MODULES_DIR)
    unwritable = [
        tree for tree in trees if tree.exists() and not os.access(tree, os.W_OK)
    ]
    if not unwritable:
        return

    for tree in unwritable:
        console.print(
            f'[red]✗ The module installer (uid {os.geteuid()}) cannot write {tree}.[/]'
        )
    if uses_production_compose():
        console.print(
            '[red]  The deployment checkout can belong to a different user than '
            "the one the installer runs as. Give the container's user write "
            'access to the mounted trees, then run the command again:[/]'
        )
        console.print(f'  {module_tree_permissions_command()}', soft_wrap=True)
    else:
        console.print(
            '[red]  Make this directory writable by the user running the '
            'installer, then run the command again.[/]'
        )
    raise SystemExit(1)


def _copy_component(
    source_dir: Path, walked: list[Path], component: str, dest: Path
) -> None:
    """Copy the walked files of one half of the package (``backend`` or
    ``frontend``) to *dest*. ``module.yaml`` never ships."""
    root = source_dir / component
    for path in walked:
        if (
            path.name == 'module.yaml'
            or path.relative_to(source_dir).parts[0] != component
        ):
            continue
        target = dest / path.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)


def stage_package_backend(package_dir: Path, into: Path) -> Path | None:
    """Lay a package's backend out under *into* the way ``module install`` does.

    Same name and same files, so ``module validate`` reads an author's package as
    the installer will (checks look for ``<name>/manifest.json``, a package keeps
    it in ``backend/``). ``None`` for a package with no backend half; an
    unreadable package raises ``OperatorError`` with the installer's reason.
    """
    meta = _parse_module_yaml(package_dir)
    if not meta['components'].get('backend', True):
        return None
    walked, _dropped = package_walk(package_dir, meta)
    dest = into / meta['name']
    _copy_component(package_dir, walked, 'backend', dest)
    return dest


def _copy_module_files(
    name: str,
    source_dir: Path,
    *,
    meta: ModuleYaml,
    has_backend: bool,
    has_frontend: bool,
) -> tuple[bool, bool]:
    """Copy the declared components, rolling both back if either fails.

    Returns which halves landed; the frontend one is skipped, not failed, when the
    frontend tree is not mounted.
    """
    _refuse_unwritable_module_trees(backend=has_backend, frontend=has_frontend)
    dest_backend = BACKEND_MODULES_DIR / name
    dest_frontend = FRONTEND_MODULES_DIR / name
    copied_backend = False
    copied_frontend = False

    try:
        # The digest and this copy share one walk (package_walk), so what was
        # verified is what lands. It refuses symlinks and drops __pycache__ and
        # tests/ (they would be importable, or collected by the repository's
        # vitest run); what it dropped is named below.
        walked, dropped = package_walk(source_dir, meta)
        if dropped:
            console.print(
                f'  [yellow]⚠ {len(dropped)} file(s) under a tests/ directory are not '
                f'installed — tests are the workbench and never ship:[/]'
            )
            for path in dropped:
                console.print(
                    f'    [yellow]- {path.relative_to(source_dir).as_posix()}[/]'
                )

        if has_backend:
            console.print(f'  Copying backend → backend/app/modules/{name}/')
            _copy_component(source_dir, walked, 'backend', dest_backend)
            copied_backend = True

            # 9. AST safety validation on the copied files
            _validate_copied_backend(dest_backend)

            # Inside the try, so a failed manifest rewrite is rolled back too.
            _merge_yaml_metadata_into_manifest(dest_backend, meta)

        if has_frontend:
            # Mounted by the dev compose file, not by a deployment one; there the
            # install belongs on the host.
            if not FRONTEND_MODULES_DIR.exists():
                console.print(
                    f'[yellow]⚠ The frontend module tree is not reachable from here '
                    f'({FRONTEND_MODULES_DIR}), so this module installed without its '
                    f'screens.[/]'
                )
                console.print(
                    '[yellow]  Run the install on the host with '
                    'INVENTARI_PROJECT_ROOT=/path/to/inventari, or mount the tree and '
                    'point INVENTARI_FRONTEND_MODULES_DIR at the mount.[/]'
                )
            else:
                console.print(f'  Copying frontend → frontend/src/modules/{name}/')
                _copy_component(source_dir, walked, 'frontend', dest_frontend)
                copied_frontend = True
                console.print('  [green]✓ Frontend files copied.[/]')

    except Exception as exc:  # rollback must cover every failure, copy errors included
        # Rollback: remove anything that was already copied
        if copied_backend and dest_backend.exists():
            shutil.rmtree(dest_backend)
            console.print(f'  [yellow]↩ Rolled back backend/app/modules/{name}/[/]')
        if copied_frontend and dest_frontend.exists():
            shutil.rmtree(dest_frontend)
            console.print(f'  [yellow]↩ Rolled back frontend/src/modules/{name}/[/]')
        console.print(f'[red]✗ Installation aborted: {exc}[/]')
        raise SystemExit(1) from exc

    return copied_backend, copied_frontend


def _print_commands(commands: list[str]) -> None:
    if not commands:
        return
    console.print('')
    console.print('[yellow]Next steps:[/]')
    for command in commands:
        # soft_wrap: a wrapped line hides where a command ends.
        console.print(f'  {command}', soft_wrap=True)


def _print_next_steps(
    name: str, *, copied_backend: bool, copied_frontend: bool, frontend_missing: bool
) -> None:
    # The commands depend on the stack that ran the install: production's frontend
    # is nginx with no npm, and a bare `docker compose` there starts the dev stack.
    _print_commands(deployment_steps(backend=copied_backend, frontend=copied_frontend))
    if frontend_missing:
        # Said last: a warning further up scrolls past.
        console.print(
            '  [yellow]This module ships screens that did not install, so it '
            'will run with no interface.[/]'
        )
        console.print(
            '  [yellow]Make the frontend module tree reachable (MODULES_GUIDE, '
            '"Install a community module"), then:[/]'
        )
        manage = f'{compose_command()} exec backend python manage.py'
        console.print(f'    {manage} module uninstall {name}')
        console.print(f'    {manage} module install <same source>')


class SignatureRecord(TypedDict):
    """The signature fields of a tracking entry."""

    signature_status: str
    signature_key_id: str
    signature_certified: bool
    signature_verified_at: str | None


def _print_signer_refusal(result: SignatureVerification) -> None:
    """Refuse an intact package over its key, with the step that helps."""
    reason = escape(str(result.reason))
    if result.signer_problem == 'withdrawn':
        console.print(f'[red]✗ Refusing to install: {reason}.[/]')
        console.print(
            '[red]  A withdrawn key vouches for nothing, and there is no switch for '
            "this. Install a release of the module signed with one of Inventari's "
            'current keys.[/]'
        )
        return
    console.print(
        f'[red]✗ Refusing to install: {reason}, so this installation cannot vouch '
        "for the publisher's signature.[/]"
    )
    console.print(
        f"[red]  Add the publisher's key to MODULE_SIGNING_PUBLIC_KEYS "
        f'(key_id=<base64 public key>, comma- or newline-separated) in '
        f"this installation's environment, recreate the backend "
        f'container ({compose_command()} up -d backend), and run the '
        f'install again. A module certified by Inventari with a key newer than '
        f'this version needs an update of Inventari instead.[/]'
    )


def _verify_package_signature(
    source_dir: Path,
    meta: ModuleYaml,
    *,
    signature_file: Path | None,
    allow_unsigned: bool,
) -> SignatureRecord:
    """Decide what this deployment thinks of the package's signature.

    Runs before any file is copied. A verified signature records the signer; an
    unsigned package installs only with the explicit switch; a failed
    verification (tampered, untrusted key, unreadable) no switch accepts.
    ``signature_verified_at`` is written only for a verified package.
    """
    from ._module_signing import verify_module_signature

    result = verify_module_signature(source_dir, meta, signature_file)

    if result.outcome == 'verified':
        signer = escape(result.key_id or 'unknown')
        console.print(
            f'  [green]✓ Certified by Inventari (signing key {signer}).[/]'
            if result.signature_certified
            else f'  [green]✓ Signature verified (signing key {signer}).[/]'
        )
        return {
            'signature_status': 'verified',
            'signature_key_id': result.key_id or 'unknown',
            'signature_certified': result.signature_certified,
            'signature_verified_at': datetime.now(UTC).isoformat(),
        }

    if result.outcome == 'invalid':
        if result.signer_problem is not None:
            _print_signer_refusal(result)
        else:
            console.print(
                f'[red]✗ Refusing to install a package with an invalid signature: '
                f'{escape(str(result.reason))}.[/]'
            )
            console.print(
                '[red]Module code runs in-process with full access to this '
                'installation, and a bad signature means the content does not '
                'match whatever was signed, or the signer is not trusted. There '
                'is no switch for this: re-sign the package and reinstall.[/]'
            )
        raise SystemExit(1)

    # outcome == 'unsigned': the package carries no signature file at all.
    if allow_unsigned:
        console.print('[yellow]⚠ Installing an UNSIGNED module.[/]')
        console.print(
            '[yellow]  Unsigned module code is not attributable to anyone who '
            'reviewed it, and it runs in-process with full access to the '
            'database and the filesystem.[/]'
        )
        return {
            'signature_status': 'unsigned',
            'signature_key_id': '',
            'signature_certified': False,
            'signature_verified_at': None,
        }

    console.print('[red]✗ Refusing to install an unsigned package.[/]')
    console.print(
        '[red]Module code runs in-process with full access to this installation. '
        'Install a package certified by Inventari or signed by a key listed in '
        'MODULE_SIGNING_PUBLIC_KEYS (see `module sign`), or pass --allow-unsigned to accept the risk '
        'explicitly.[/]'
    )
    raise SystemExit(1)


def _do_install(
    source_dir: Path,
    *,
    original_source: str,
    source_rev: str | None = None,
    source_commit: str | None = None,
    signature_file: Path | None = None,
    allow_unsigned: bool = False,
) -> None:
    # 1. Parse module.yaml
    try:
        meta = _parse_module_yaml(source_dir)
    except ValueError as exc:
        if not (source_dir / 'module.yaml').exists():
            # Name what the user pointed at: the temp clone is gone by now.
            at_rev = f' at revision {source_rev}' if source_rev else ''
            console.print(
                f'[red]✗ module.yaml not found in {original_source}{at_rev}.[/]'
            )
        else:
            console.print(f'[red]✗ Invalid module.yaml: {exc}[/]')
        raise SystemExit(1) from exc

    name = meta['name']

    console.print(
        f"[blue]Installing module '[bold]{name}[/bold]' v{meta['version']}...[/]"
    )

    # 1a. Signature verification, before any file is copied or validated.
    signature_record = _verify_package_signature(
        source_dir,
        meta,
        signature_file=signature_file,
        allow_unsigned=allow_unsigned,
    )

    tracking = _check_install_guards(meta, name, source_dir)

    declares_frontend = meta['components'].get('frontend', True)

    # 8. Copy (backend to its final location, validated in place, rolled back on failure)
    copied_backend, copied_frontend = _copy_module_files(
        name,
        source_dir,
        meta=meta,
        has_backend=meta['components'].get('backend', True),
        has_frontend=declares_frontend,
    )

    # 10. Update tracking file
    tracking[name] = TrackingEntry(
        version=meta['version'],
        source=original_source,
        **({'source_rev': source_rev} if source_rev else {}),
        **({'source_commit': source_commit} if source_commit else {}),
        installed_at=datetime.now(UTC).isoformat(),
        has_backend=copied_backend,
        has_frontend=copied_frontend,
        declares_frontend=declares_frontend,
        requires=meta.get('requires', []),
        inventari_min_version=meta['inventari_min_version'],
        **signature_record,
    )
    _save_tracking(tracking)

    # Declared screens that did not install make the install half done.
    frontend_missing = declares_frontend and not copied_frontend

    if frontend_missing:
        console.print(
            f'\n[yellow]⚠ Module [bold]{name}[/bold] v{meta["version"]} installed '
            f'without its frontend.[/]'
        )
    else:
        console.print(
            f'\n[green]✓ Module [bold]{name}[/bold] v{meta["version"]} installed successfully![/]'
        )

    _print_next_steps(
        name,
        copied_backend=copied_backend,
        copied_frontend=copied_frontend,
        frontend_missing=frontend_missing,
    )

    if frontend_missing:
        # No rollback, but exit non-zero so scripts can tell this from a full install.
        raise SystemExit(1)


# ---------------------------------------------------------------------------
# Uninstall
# ---------------------------------------------------------------------------


def uninstall_module(
    name: str, *, force: bool = False, drop_data: bool = False, check: bool = False
) -> None:
    """Remove an installed community module.

    By default this removes code, not data: the module's tables stay, and what is
    left behind is counted and printed before the operator confirms.

    ``drop_data=True`` runs the ``on_uninstall`` hook, which by default downgrades
    the module's migrations to base (``DROP TABLE`` on every table it owns, for
    every organization), confirmed by typing ``data``.

    ``check=True`` stops after the refusals, having changed nothing.
    """
    _refuse_outside_the_module_script('uninstall')

    # 1. Guard: not a core module
    if name in _get_reserved_module_names():
        console.print(
            f"[red]✗ '{name}' is a core module and cannot be uninstalled via this command.[/]"
        )
        raise SystemExit(1)

    # 2. Guard: must be tracked
    tracking = _load_tracking()
    if name not in tracking:
        console.print(
            f"[red]✗ Module '{name}' is not tracked as a community module. "
            f'Use [bold]module list[/bold] to see installed modules.[/]'
        )
        raise SystemExit(1)

    entry = tracking[name]

    # 3. Reverse dependency check
    dependents = [
        mod
        for mod, data in tracking.items()
        if mod != name and name in _load_module_yaml_requires(mod, tracking)
    ]
    if dependents:
        console.print(
            f"[red]✗ Cannot uninstall '{name}': the following modules depend on it:[/]"
        )
        for dep in dependents:
            console.print(f'    - {dep}')
        console.print('  Uninstall those modules first.')
        raise SystemExit(1)

    if check:
        return

    # 4. What stays behind. Before any prompt, while the module's models (the
    # source of the table names) are still on disk.
    _print_orphan_report(name, drop_data=drop_data)

    # 5. Confirmation: removing code is reversible, dropping tables is not.
    if not force:
        _confirm_uninstall(name, drop_data=drop_data)
    elif drop_data:
        # --force skips the typed 'data' gate: say so BEFORE anything is removed.
        console.print(
            f"[red]--force: skipping the type-'data' confirmation. This will "
            f'DROP every table module {name!r} owns, with the data of every '
            f'organization on this installation. This cannot be undone.[/]'
        )

    # 6. Run on_uninstall BEFORE deleting files, and only when the data is to go.
    # A hook failure aborts the uninstall, keeping files and database consistent.
    dest_backend = BACKEND_MODULES_DIR / name
    dest_frontend = FRONTEND_MODULES_DIR / name
    # Check write access before the hook: a data drop followed by a failed delete
    # leaves the module half-uninstalled.
    if dest_backend.exists() or dest_frontend.exists():
        _refuse_unwritable_module_trees(
            backend=dest_backend.exists(), frontend=dest_frontend.exists()
        )

    tables_dropped = False
    hook_skipped = False
    module_tables: list[str] = []
    tables_left: list[str] | None = None
    if drop_data and entry.get('has_backend', True) and dest_backend.exists():
        # Collected before the hook: the summary checks the database for them, as a
        # hook that returns cleanly may have dropped nothing.
        module_tables = sorted(_module_table_names(name))
        tables_dropped = _run_on_uninstall_hook(name)
        hook_skipped = not tables_dropped
        if tables_dropped:
            tables_left = _tables_still_present(module_tables)

    # 7. Delete files
    if entry.get('has_backend', True) and dest_backend.exists():
        shutil.rmtree(dest_backend)
        console.print(f'  Removed backend/app/modules/{name}/')

    if entry.get('has_frontend', True) and dest_frontend.exists():
        shutil.rmtree(dest_frontend)
        console.print(f'  Removed frontend/src/modules/{name}/')

    # 8. Update tracking
    del tracking[name]
    _save_tracking(tracking)

    # 9. Forget the installation record. The registry runs ``on_install`` only when
    # the version differs from this row, so a stale row means a reinstall gets no
    # seed or defaults while ``db upgrade-modules`` recreates the tables.
    _forget_installation_record(name)

    console.print(f'\n[green]✓ Module [bold]{name}[/bold] uninstalled.[/]')
    _print_drop_summary(
        drop_data=drop_data,
        hook_skipped=hook_skipped,
        module_tables=module_tables,
        tables_left=tables_left,
        tables_dropped=tables_dropped,
    )
    _print_commands(
        deployment_steps(backend=True, frontend=bool(entry.get('has_frontend', True)))
    )


def _print_drop_summary(
    *,
    drop_data: bool,
    hook_skipped: bool,
    module_tables: list[str],
    tables_left: list[str] | None,
    tables_dropped: bool,
) -> None:
    """Report the drop from what was checked in the schema, not from the hook.

    A skipped downgrade or an empty ``downgrade()`` returns cleanly, so a claim
    nobody verified is not made.

    Surviving tables still exit 0: the files are already gone, and the exit code
    says the uninstall completed; the summary names the survivors and the command
    to finish by hand.
    """
    if drop_data and hook_skipped:
        # The module was not in the registry (typically a broken module.py), so its
        # migration downgrade did not run.
        console.print(
            '[yellow]Its tables and their data were NOT dropped: the module '
            'never loaded into the registry, so the drop-hook could not run. '
            'The files are removed; the schema is still there. Fix the module '
            'and uninstall it again to drop the tables, or remove them by '
            'hand with `python manage.py db`.[/]'
        )
    elif drop_data and tables_left is None and module_tables:
        # The schema could not be read, so the drop is unverified.
        console.print(
            '[yellow]The drop-hook ran, but the summary could not read the '
            "schema to verify the drop. Check the module's tables by hand "
            'with `python manage.py db` before reinstalling.[/]'
        )
    elif drop_data and tables_left:
        # A missing migrations directory or an empty downgrade() drops nothing
        # without raising: name what survived.
        console.print(
            f'[yellow]The drop-hook ran, but {len(tables_left)} of its table(s) '
            f'are still in the database: {", ".join(tables_left)}. The '
            "module's downgrade did not drop them — remove them by hand "
            'with `python manage.py db` before reinstalling.[/]'
        )
    elif drop_data and tables_dropped and module_tables:
        # Named tables, verified gone: the only case that says "dropped".
        console.print('[yellow]Its tables and their data were dropped.[/]')
    elif drop_data and tables_dropped:
        # No table names were collected (only __tablename__ and create_table are
        # read), so "dropped" would verify nothing.
        console.print(
            '[yellow]The drop-hook ran, but the module owns no tables this '
            'tool could name, so the drop is unverified. Check what remains '
            'by hand with `python manage.py db` before reinstalling.[/]'
        )
    elif drop_data:
        # The backend files were already gone, so no hook ran.
        console.print(
            "[yellow]Its tables were not touched: the module's backend files "
            'were already gone, so there was nothing to run the drop against. '
            'Inspect what remains with `python manage.py db` if in doubt.[/]'
        )
    else:
        console.print(
            '[green]Its tables and their data were kept — reinstalling the module '
            'picks them up where they are.[/]'
        )


def _print_orphan_report(name: str, *, drop_data: bool) -> None:
    """Print what this uninstall leaves behind (or is about to destroy).

    With ``--drop-data`` the module's own tables are dropped; the rest still
    survives, orphaned, because the code that read it is gone.
    """
    from ._module_orphans import collect_orphans

    report = collect_orphans(name)
    groups = list(report.groups)
    if report.failures:
        # A failed probe must not read as "No stored data was found": the operator
        # decides about --drop-data from this.
        console.print(
            f"[red]Could not check what module '{name}' leaves behind: a "
            'check failed. That is not the same as the module having '
            'stored nothing.[/]'
        )
        for failure in report.failures:
            console.print(f'  - {failure}', markup=False)
        if not groups:
            return
        console.print('[yellow]The list below is incomplete.[/]')
    elif not groups:
        console.print(f"  No stored data was found for module '{name}'.")
        return

    def _lines(selected: list, *, dropped: bool = False) -> None:
        for group in selected:
            console.print(f'  • [bold]{group.reads_as()}[/bold]')
            console.print(f'      {(dropped and group.where_dropped) or group.where}')
            for detail in group.names:
                console.print(f'      - {detail}')

    console.print('')
    if not drop_data:
        console.print(f"[blue]What stays behind when '{name}' is removed:[/]")
        _lines(groups)
        console.print('')
        return

    doomed = [g for g in groups if g.goes_with_drop_data]
    surviving = [g for g in groups if not g.goes_with_drop_data]
    if doomed:
        console.print('[red]--drop-data will destroy, for every organization:[/]')
        _lines(doomed, dropped=True)
    if surviving:
        # The flag drops only the module's schema.
        console.print('[yellow]Left behind even with --drop-data:[/]')
        _lines(surviving)
    console.print('')


def _confirm_uninstall(name: str, *, drop_data: bool) -> None:
    """Ask before removing, and ask differently when data is at stake.

    Dropping tables (every organization) takes the typed word ``data``, which a
    reflex or a stray newline in a script cannot produce.
    """
    import typer

    if not drop_data:
        confirmed = typer.confirm(
            f"Remove the files of module '{name}'? Its tables and their data "
            f'will be kept.'
        )
        if not confirmed:
            console.print('[yellow]Uninstall cancelled.[/]')
            raise SystemExit(0)
        return

    console.print(
        f"[red]--drop-data will DROP every table module '{name}' owns, with the "
        f'data of every organization on this installation. This cannot be '
        f'undone: a reinstall brings back empty tables.[/]'
    )
    typed = typer.prompt("Type the word 'data' to confirm, anything else to cancel")
    if typed.strip().lower() != 'data':
        console.print('[yellow]Uninstall cancelled — nothing was removed.[/]')
        raise SystemExit(0)


def _forget_installation_record(name: str) -> None:
    """Delete the ``module_installations`` row for *name*.

    A leftover row makes a reinstall of the same version skip ``on_install``. An
    unreachable database is a warning, not a failed uninstall: the files are
    already gone.
    """
    from sqlalchemy.exc import SQLAlchemyError

    try:
        from app.database import SessionLocal
        from app.models.module_installation import ModuleInstallation

        with SessionLocal() as db:
            deleted = (
                db.query(ModuleInstallation)
                .filter(ModuleInstallation.module_name == name)
                .delete()
            )
            db.commit()
        if deleted:
            console.print(
                '  Cleared the installation record (reinstall runs on_install).'
            )
    except SQLAlchemyError as exc:
        console.print(
            f'[yellow]⚠ Could not clear the installation record for {name!r}: {exc}[/]'
        )
        console.print(
            '[yellow]  Reinstalling the same version will skip its on_install hook '
            "until that row is gone (table 'module_installations').[/]"
        )


def _module_table_names(name: str) -> set[str]:
    """Tables the module owns, read from its models and migrations.

    Call while its files are still on disk.
    """
    from app.core.architecture_lint._quality_checks import (
        _collect_module_tablenames,
    )

    return _collect_module_tablenames(BACKEND_MODULES_DIR / name)


def _tables_still_present(table_names: list[str]) -> list[str] | None:
    """Which of the module's tables the database still holds.

    ``None`` means the schema could not be read, so no drop may be claimed.
    """
    from sqlalchemy import create_engine, inspect
    from sqlalchemy.exc import SQLAlchemyError

    try:
        from app.cli.commands_db import _migration_db_url

        url = _migration_db_url().replace('postgresql+asyncpg', 'postgresql')
        engine = create_engine(url)
        try:
            existing = set(inspect(engine).get_table_names())
        finally:
            engine.dispose()
    except SQLAlchemyError as exc:
        console.print(
            f'[yellow]⚠ Could not read the schema to verify the drop: {exc}[/]'
        )
        return None

    return [t for t in table_names if t in existing]


def _run_on_uninstall_hook(name: str) -> bool:
    """Invoke the module's ``on_uninstall`` hook (by default: migrations down to base).

    A failure aborts the uninstall, leaving the files. Returns ``False`` when the
    module is not in the registry: the hook did not run and nothing was dropped.
    """
    from app.core.context import ModuleContext
    from app.core.events import event_bus
    from app.core.module_identity import module_scope
    from app.core.module_registry import module_registry

    module = module_registry.get(name)
    if module is None:
        console.print(
            f'[yellow]⚠ Module {name!r} not found in the registry — '
            f'skipping on_uninstall hook.[/]'
        )
        # The summary must not claim a drop.
        return False

    console.print('  Running on_uninstall hook (migration downgrade)...')
    try:
        with module_scope(name):
            module.on_uninstall(ModuleContext(event_bus=event_bus))
    except Exception as exc:  # any hook failure aborts the uninstall
        console.print(f'[red]✗ on_uninstall hook failed: {exc}[/]')
        console.print('[red]Uninstall aborted — module files left in place.[/]')
        raise SystemExit(1) from exc
    return True


def _load_module_yaml_requires(
    module_name: str,
    tracking: dict[str, TrackingEntry] | None = None,
) -> list[str]:
    """Read requires list from a module's tracking entry, if available."""
    if tracking is None:
        tracking = _load_tracking()
    entry = tracking.get(module_name)
    return list(entry.get('requires', [])) if entry else []


# ---------------------------------------------------------------------------
# List community modules
# ---------------------------------------------------------------------------


def list_community_modules() -> list[tuple[str, TrackingEntry]]:
    """Return a list of (name, entry) tuples from the tracking file."""
    return list(_load_tracking().items())
