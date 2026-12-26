"""CLI utilities and shared bootstrap logic."""

import os

import typer
from rich.console import Console

console = Console()

#: ``INVENTARI_ENV`` values that mark a ``DEBUG``-off install as disposable (e.g. a
#: staging copy).
DISPOSABLE_ENVIRONMENTS = ('development', 'staging')


class NotDisposableError(RuntimeError):
    """The install did not say it is for development, testing or staging."""


def check_disposable_install(
    action: str, *, allowed: tuple[str, ...] = DISPOSABLE_ENVIRONMENTS
) -> None:
    """Raise unless the install says its data may be thrown away.

    Production says nothing (``DEBUG`` off, no ``INVENTARI_ENV``), so this needs a
    positive answer: ``DEBUG`` or ``TESTING`` on, or ``INVENTARI_ENV`` (alias
    ``ENVIRONMENT``) naming one of *allowed*. Either name saying production refuses
    regardless. *action* finishes "This command …" in the refusal.
    """
    from app.config import settings

    # ENVIRONMENT is an alias; INVENTARI_ENV (documented in .env.example) wins.
    env = os.environ.get('INVENTARI_ENV')
    said = env if env is not None else os.environ.get('ENVIRONMENT', '')
    if said.lower() in ('production', 'prod'):
        reason = f'this install says it is {said!r}'
    elif settings.DEBUG or settings.TESTING or said.lower() in allowed:
        return
    else:
        if env is not None:
            named = repr(env)
        elif said:
            named = f'not set; the ENVIRONMENT alias is {said!r}'
        else:
            named = 'not set'
        reason = (
            f'DEBUG is {settings.DEBUG}, TESTING is {settings.TESTING} and '
            f'INVENTARI_ENV is {named}'
        )
    raise NotDisposableError(
        f'This command {action}, so it runs only where DEBUG or TESTING is on '
        f'or INVENTARI_ENV is one of: {", ".join(allowed)}. Here {reason}.'
    )


def guard_disposable_install(action: str) -> None:
    """`check_disposable_install` for a command: print the refusal and exit 1."""
    try:
        check_disposable_install(action)
    except NotDisposableError as exc:
        console.print(f'[bold red]ERROR:[/] {exc}')
        raise typer.Exit(code=1) from exc


def bootstrap_db():
    """Initialize database connection. Call lazily — only when a command needs DB."""
    from app.core.module_registry import module_registry

    module_registry.discover_modules()
