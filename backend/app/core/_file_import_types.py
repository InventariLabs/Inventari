"""The shapes the shared sheet reader hands to the import screens."""

from typing import TypedDict


class FileAnalysis(TypedDict):
    """What ``analyze_import_file`` reads off an uploaded sheet."""

    headers: list[str]
    preview_rows: list[dict[str, object]]
    preview_rows_as_written: list[dict[str, object]]
    total_rows: int
    filled_counts: dict[str, int]
    preview_not_numbers: dict[str, list[int]]
