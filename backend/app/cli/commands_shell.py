from rich.console import Console

console = Console()


def shell_command():
    """Open interactive Inventari Shell Plus (IPython)."""
    # shell.py does model auto-import, session setup and the IPython fallback
    import shell

    shell.main()
