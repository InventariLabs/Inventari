"""Upgrading an installed community module in place.

Not an uninstall and install: with ``--drop-data`` that drops the module's tables.
An upgrade is:

- the same verification as an install: being an upgrade earns no trust;
- a replacement of the files, so one that v0.2 dropped does not keep running;
- the module's own migrations, from the new files;
- ``on_upgrade`` at the next boot, not here: it belongs to the new code, which
  this process has not imported.

``module_installations`` keeps the installed version on purpose: the difference is
what makes the next boot run the hook.
"""

from __future__ import annotations

import shutil
import tempfile
from datetime import UTC, datetime
from pathlib import Path

from rich.console import Console

from app.core.version import check_min_version, parse_version

from ._module_meta import (
    BACKEND_MODULES_DIR,
    FRONTEND_MODULES_DIR,
    ModuleYaml,
    TrackingEntry,
    _load_tracking,
    _parse_module_yaml,
    _save_tracking,
    _unmet_requirements,
    deployment_steps,
)

console = Console()


def upgrade_module(
    source: str,
    rev: str | None = None,
    *,
    signature_file: Path | None = None,
    allow_unsigned: bool = False,
    force: bool = False,
) -> None:
    """Upgrade an already installed community module from *source*."""
    from .module_packaging import _refuse_on_an_image_only_install, resolve_source

    _refuse_on_an_image_only_install('upgraded')
    source_dir, is_tmp, commit = resolve_source(source, rev)
    try:
        _do_upgrade(
            source_dir,
            original_source=source,
            source_rev=rev,
            source_commit=commit,
            signature_file=signature_file,
            allow_unsigned=allow_unsigned,
            force=force,
        )
    finally:
        if is_tmp:
            shutil.rmtree(source_dir, ignore_errors=True)


def _check_upgrade_guards(
    meta: ModuleYaml, name: str, source_dir: Path, *, force: bool
) -> dict:
    """Refuse the upgrade before a single file moves."""
    tracking = _load_tracking()

    if name not in tracking:
        console.print(
            f"[red]✗ Module '{name}' is not installed as a community module. "
            f'Use [bold]module install[/bold] for a first install.[/]'
        )
        raise SystemExit(1)

    version_error = check_min_version(meta['inventari_min_version'])
    if version_error:
        console.print(f"[red]✗ Module '{name}' {version_error}.[/]")
        raise SystemExit(1)

    installed = tracking[name].get('version', '')
    _check_version_direction(name, installed, meta['version'], force=force)

    for dep in _unmet_requirements(
        meta.get('requires', []), tracking, BACKEND_MODULES_DIR
    ):
        console.print(f"[red]✗ Required module '{dep}' is not installed.[/]")
        raise SystemExit(1)

    for declared, component in (
        (meta['components'].get('backend', True), 'backend'),
        (meta['components'].get('frontend', True), 'frontend'),
    ):
        if declared and not (source_dir / component).exists():
            console.print(
                f'[red]✗ module.yaml declares {component}=true but no '
                f'{component}/ directory found.[/]'
            )
            raise SystemExit(1)

    return tracking


def _check_version_direction(
    name: str,
    installed: str,
    incoming: str,
    *,
    force: bool,
) -> None:
    """Refuse an upgrade that is not one, unless the operator insists.

    Reinstalling the same version or going back is legitimate but must not happen
    by accident: both run the new package's migrations forward.
    """
    try:
        going_forward = parse_version(incoming) > parse_version(installed)
        same = parse_version(incoming) == parse_version(installed)
    except ValueError:
        # Module versions are free-form: do not refuse, but say the check was skipped.
        console.print(
            f'[yellow]⚠ Cannot compare versions {installed!r} → {incoming!r}; '
            f'proceeding without a direction check.[/]'
        )
        return

    if going_forward:
        return
    what = 'the version already installed' if same else 'an older version'
    if not force:
        console.print(
            f"[red]✗ Package for '{name}' is {what} "
            f'(installed v{installed}, package v{incoming}).[/]'
        )
        console.print(
            '[red]  Pass --force to install it anyway. Downgrading runs the '
            "older package's migrations forward, which is not the same as "
            'undoing the newer ones.[/]'
        )
        raise SystemExit(1)
    console.print(f'[yellow]⚠ Installing {what} (forced).[/]')


def _swap_module_files(
    name: str, source_dir: Path, meta: ModuleYaml
) -> tuple[bool, bool]:
    """Replace the installed files with the package's, or leave them be.

    The old tree moves aside first, so a file v0.2 deleted does not survive to
    import and register. If anything fails (AST validation included) the old tree
    moves back.
    """
    from .module_packaging import _copy_module_files, _refuse_unwritable_module_trees

    dest_backend = BACKEND_MODULES_DIR / name
    dest_frontend = FRONTEND_MODULES_DIR / name
    # Moving needs write access to the parent: check before the first move, so no
    # EACCES leaves the tree half moved.
    _refuse_unwritable_module_trees(
        backend=dest_backend.exists(), frontend=dest_frontend.exists()
    )
    backup_root = Path(tempfile.mkdtemp(prefix=f'inventari_upgrade_{name}_'))
    saved: list[tuple[Path, Path]] = []

    for dest in (dest_backend, dest_frontend):
        if dest.exists():
            keep = backup_root / dest.parent.name / dest.name
            keep.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(dest), str(keep))
            saved.append((dest, keep))

    try:
        copied = _copy_module_files(
            name,
            source_dir,
            meta=meta,
            has_backend=meta['components'].get('backend', True),
            has_frontend=meta['components'].get('frontend', True),
        )
    except BaseException:  # the previous copy is restored on any exit, then re-raised
        for dest, keep in saved:
            if dest.exists():
                shutil.rmtree(dest)
            shutil.move(str(keep), str(dest))
        console.print(f'  [yellow]↩ Restored the previously installed {name}.[/]')
        shutil.rmtree(backup_root, ignore_errors=True)
        raise

    shutil.rmtree(backup_root, ignore_errors=True)
    return copied


def _run_module_migrations_after_upgrade(name: str) -> None:
    """Bring the module's schema to the new package's head.

    ``on_upgrade`` defaults to ``pass``, so it applies no migration. The
    entrypoint's ``db upgrade-modules`` would at the next start; doing it here
    means the restart finds the schema ready.
    """
    from app.core.module_migrations import module_migrations_dir, run_module_migrations

    try:
        module_migrations_dir(name)
    except FileNotFoundError:
        return

    console.print('  Running module migrations...')
    try:
        run_module_migrations(name, 'upgrade')
    except Exception as exc:  # the operator decides what to do next
        console.print(f'[red]✗ Module migrations failed: {exc}[/]')
        console.print(
            '[red]  The new files are installed, but the upgrade is NOT '
            'recorded: tracking still names the previous version, which is '
            'the one the schema can answer for. Fix the migration and run '
            '[bold]module upgrade[/bold] again — the forward path accepts '
            'it — or [bold]db upgrade-modules[/bold] on the next start.[/]'
        )
        raise SystemExit(1) from exc


def _do_upgrade(
    source_dir: Path,
    *,
    original_source: str,
    source_rev: str | None,
    source_commit: str | None,
    signature_file: Path | None,
    allow_unsigned: bool,
    force: bool,
) -> None:
    from .module_packaging import _verify_package_signature

    try:
        meta = _parse_module_yaml(source_dir)
    except ValueError as exc:
        console.print(f'[red]✗ Invalid module.yaml: {exc}[/]')
        raise SystemExit(1) from exc

    name = meta['name']
    tracking = _check_upgrade_guards(meta, name, source_dir, force=force)
    installed = tracking[name].get('version', '')

    console.print(
        f"[blue]Upgrading module '[bold]{name}[/bold]' "
        f'v{installed} → v{meta["version"]}...[/]'
    )

    signature_record = _verify_package_signature(
        source_dir,
        meta,
        signature_file=signature_file,
        allow_unsigned=allow_unsigned,
    )

    copied_backend, copied_frontend = _swap_module_files(name, source_dir, meta)

    # Record only after the migrations succeed, so nothing says v0.2.0 while the
    # schema is at 0.1.0; a retry then takes the forward path.
    _run_module_migrations_after_upgrade(name)

    declares_frontend = meta['components'].get('frontend', True)
    # Written in full, not merged: a field the new source lacks (``--rev``) must not
    # be inherited. ``installed_at`` is the exception.
    tracking[name] = TrackingEntry(
        version=meta['version'],
        source=original_source,
        **({'source_rev': source_rev} if source_rev else {}),
        **({'source_commit': source_commit} if source_commit else {}),
        installed_at=tracking[name].get('installed_at', datetime.now(UTC).isoformat()),
        has_backend=copied_backend,
        has_frontend=copied_frontend,
        declares_frontend=declares_frontend,
        requires=meta.get('requires', []),
        inventari_min_version=meta['inventari_min_version'],
        signature_status=signature_record['signature_status'],
        signature_key_id=signature_record['signature_key_id'],
        signature_verified_at=signature_record.get('signature_verified_at'),
        previous_version=installed,
        upgraded_at=datetime.now(UTC).isoformat(),
    )
    _save_tracking(tracking)

    console.print(
        f'\n[green]✓ Module [bold]{name}[/bold] upgraded to v{meta["version"]}.[/]'
    )
    console.print(
        '[green]  Data was not touched: the module keeps the tables it had.[/]'
    )
    console.print('')
    console.print('[yellow]Next steps:[/]')
    # As for install: rebuild the production frontend, restart the dev server.
    for command in deployment_steps(backend=True, frontend=copied_frontend):
        console.print(f'  {command}', soft_wrap=True)
    console.print(
        f'[yellow]  The on_upgrade hook runs on that restart, from v'
        f'{meta["version"]}\'s own code, with old_version="{installed}".[/]'
    )
