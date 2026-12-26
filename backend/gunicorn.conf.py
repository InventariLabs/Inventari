"""Gunicorn configuration — logging only.

Workers, binds and timeouts stay on the command line, where they are set.

The gunicorn arbiter logs and forks before any worker imports ``app.main``, so
only this file can give it the dev server's ``log_config.yaml``.

``errorlog``/``accesslog`` are ``None`` because ``Logger.setup()`` would attach
its own handler for each on top of ``logconfig_dict``, printing every line
twice. Access logging still works through the root handler.
"""

from pathlib import Path

import yaml

logconfig_dict = yaml.safe_load((Path(__file__).parent / 'log_config.yaml').read_text())

errorlog = None
accesslog = None
