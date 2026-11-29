"""The document tests' heading anchors are the ones GitHub gives.

A link checked against anchors GitHub does not produce passes the test and
leads nowhere on the page a reader opens. These are the cases where a simpler
rule goes wrong.
"""

from __future__ import annotations

import pytest

from ._markdown_anchors import anchors, slug

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ('heading', 'anchor'),
    [
        ("Keeping the server's logs", 'keeping-the-servers-logs'),
        ('Update & restore', 'update--restore'),
        ('`FILE_STORAGE_BACKEND`', 'file_storage_backend'),
        ('The snake_case name', 'the-snake_case-name'),
        ('An _emphasised_ word', 'an-emphasised-word'),
        ('`__init__.py` and **bold**', '__init__py-and-bold'),
        ('[Linked](guide.md) heading', 'linked-heading'),
        ('Português (Brasil)', 'português-brasil'),
    ],
)
def test_a_heading_takes_githubs_slug(heading: str, anchor: str) -> None:
    assert slug(heading) == anchor


def test_a_repeated_heading_is_numbered_in_order() -> None:
    markdown = '## Notes\n\n## Notes\n\n## Notes\n\n## Notes 1\n'
    assert anchors(markdown) == {'notes', 'notes-1', 'notes-2', 'notes-1-1'}


def test_a_hash_line_in_a_fenced_block_is_not_a_heading() -> None:
    markdown = (
        '## Install\n\n```bash\n# Restore\nmake restore\n```\n\n~~~\n# Back\n~~~\n'
    )
    assert anchors(markdown) == {'install'}


def test_a_closing_hash_sequence_is_not_part_of_the_heading() -> None:
    assert anchors('### Backups ###\n') == {'backups'}
