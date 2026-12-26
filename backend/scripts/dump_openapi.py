#!/usr/bin/env python
"""Dump the app's OpenAPI schema in its canonical, committable form.

`docs/api/openapi.json` is for readers who explore the API without running the
backend (Postman / Insomnia / Bruno import — see MODULES_GUIDE.md). Production
serves no `/openapi.json` (`main.py` gates it on DEBUG), so the committed file is
the only export there is. `make check-openapi-fresh` (in `make check-frontend`)
fails when it drifts from this dump; run `make generate-openapi` after changing
endpoints or response models.

`paths` and `components.schemas` are sorted by key, so that router registration
order (module discovery order) cannot change the file.
`frontend/scripts/generate-api-types.sh` canonicalises for the same reason.

Usage:
    python -m scripts.dump_openapi            # canonical dump to stdout
    make generate-openapi                     # write docs/api/openapi.json
    make check-openapi-fresh                  # fail when the artifact drifted

`-m`, not `python scripts/dump_openapi.py`: running a file by path puts its own
directory on `sys.path` instead of the project root, and the app does not import.
"""

from __future__ import annotations

import json
from typing import Any

# The start of the `pattern` pydantic 2.13 writes for a `Decimal` string, whatever
# its digit limits; 2.14 writes none.
_DECIMAL_PATTERN_PREFIX = '^(?!^[-+.]*$)[+-]?0*'


def _drop_decimal_patterns(node: Any) -> None:
    if isinstance(node, dict):
        pattern = node.get('pattern')
        if isinstance(pattern, str) and pattern.startswith(_DECIMAL_PATTERN_PREFIX):
            del node['pattern']
        for value in node.values():
            _drop_decimal_patterns(value)
    elif isinstance(node, list):
        for value in node:
            _drop_decimal_patterns(value)


def canonical(schema: dict[str, Any]) -> dict[str, Any]:
    """Sort the path and schema maps so the dump depends on the API alone.

    Also drops the `Decimal` patterns, so the container's pydantic version does
    not decide the artifact. All else keeps its order and content.
    """
    _drop_decimal_patterns(schema)
    if 'paths' in schema:
        schema['paths'] = dict(sorted(schema['paths'].items()))
    components = schema.get('components')
    if isinstance(components, dict) and 'schemas' in components:
        components['schemas'] = dict(sorted(components['schemas'].items()))
    return schema


def main() -> int:
    # Imported late: it builds the app and logs at startup. No server, lifespan or
    # database is needed (see OPENAPI_JSON in the Makefile).
    from app.main import app

    print(json.dumps(canonical(app.openapi()), indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
