"""Installation-wide unit seeding for the non-profile boot path.

An entry point for ``app.seed_data`` and the CLI; the catalogue and the writing both
live in :mod:`app.seed_profiles.base`, so the two paths cannot drift.
"""

from sqlalchemy.orm import Session

from app.seed_profiles.base import seed_uom as _seed_uom_base


def seed_uom(db: Session, *, insert_only: bool = False, commit: bool = True) -> None:
    """Add the standard Units of Measure.

    By default the run also corrects ``rounding``, the one property the catalogue owns,
    on units already there, and leaves their names, factors and symbols as the
    installation has them. ``insert_only`` leaves existing rows alone entirely.
    """
    _seed_uom_base(db, insert_only=insert_only, commit=commit)
