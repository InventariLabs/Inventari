"""Gunicorn configuration — logging, and how the workers share the application.

Workers, binds and timeouts stay on the command line, where they are set.

The application is imported once, by the arbiter, and the workers are forked
from it: they share that memory, which each would otherwise hold for itself
(``DEPLOYMENT.md``, "Sizing the services to the host"). What a process must own
— a connection, a thread, a name of its own — is therefore made when the worker
starts, in ``on_startup``, never at import.

The arbiter logs before it imports ``app.main``, so only this file can give it
the dev server's ``log_config.yaml``.

``errorlog``/``accesslog`` are ``None`` because ``Logger.setup()`` would attach
its own handler for each on top of ``logconfig_dict``, printing every line
twice. Access logging still works through the root handler.
"""

import gc
from pathlib import Path

import yaml

logconfig_dict = yaml.safe_load((Path(__file__).parent / 'log_config.yaml').read_text())

errorlog = None
accesslog = None

preload_app = True


def pre_fork(server, worker):
    """Keep the collector off what the workers share: visiting an object writes
    to its page, and a written page stops being shared."""
    gc.freeze()
