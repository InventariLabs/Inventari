"""Every demo instance lends to the same borrowers; its addresses say which one.

The seed lends to the same four borrowers in every sandbox, so without a tag
the reminder worker sends each sandbox's late loan to the same address and
the catcher shows the mails as duplicates. Each organization tags its
borrower addresses, so two sandboxes never write the same address and a
re-seed of one sandbox keeps the address its bookings carry.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.partner import Partner
from app.models.user import User
from app.modules.equipment.models import EquipmentAssignment
from app.modules.rentals.models import RentalBooking
from app.services.token_service import get_password_hash
from seed_demo_data import (
    DEMO_RENTAL_BORROWERS,
    DEMO_RENTAL_PROFILE_CODE,
    clean_seed_data,
    seed_organization,
)

pytestmark = pytest.mark.integration

MODULES = {'equipment', 'rentals'}


def _tag(address: str) -> str:
    """The plus-suffix that names the instance, or an empty string."""
    local, _at, _domain = address.partition('@')
    return local.partition('+')[2]


def _untagged(address: str) -> str:
    local, _at, domain = address.partition('@')
    return f'{local.partition("+")[0]}@{domain}'


def _seed_a_demo_organization(db: Session, name: str) -> tuple[uuid.UUID, uuid.UUID]:
    """One organization seeded the way the demo seeds one, as far as rentals need."""
    org = Organization(
        id=uuid.uuid4(),
        name=name,
        enabled_modules=sorted({'core', *MODULES}),
    )
    admin = User(
        id=uuid.uuid4(),
        organization_id=org.id,
        email=f'demo-borrower+{uuid.uuid4().hex[:8]}@example.com',
        full_name='Demo Administrator',
        hashed_password=get_password_hash('demo-test-password'),
        role='admin',
        is_active=True,
    )
    db.add(org)
    db.commit()
    db.add(admin)
    db.commit()
    seed_organization(db, org.id, admin.id, items=1, modules=MODULES)
    return org.id, admin.id


def _addresses(db: Session, org_id: uuid.UUID) -> dict[str, set[str]]:
    profile = db.scalar(
        select(Partner.email).where(
            Partner.organization_id == org_id,
            Partner.code == DEMO_RENTAL_PROFILE_CODE,
        )
    )
    assert profile is not None, 'the demo kept no profile for the borrower'
    bookings = set(
        db.scalars(
            select(RentalBooking.borrower_email).where(
                RentalBooking.organization_id == org_id
            )
        )
    )
    # The equipment desk also hands assets to colleagues, who are not the
    # rentals demo's borrowers; only the addresses a loan wrote are its own.
    assignments = set(
        db.scalars(
            select(EquipmentAssignment.assigned_to_email).where(
                EquipmentAssignment.organization_id == org_id
            )
        )
    )
    return {
        'bookings': bookings,
        'profile': {profile},
        'loan_assignments': assignments & bookings,
    }


class TestBorrowerAddressesNameTheirInstance:
    def test_two_organizations_get_different_borrower_addresses(
        self, db_session: Session
    ) -> None:
        first, _admin = _seed_a_demo_organization(db_session, 'First demo')
        second, _other_admin = _seed_a_demo_organization(db_session, 'Second demo')

        one = _addresses(db_session, first)
        two = _addresses(db_session, second)

        for what in ('bookings', 'profile', 'loan_assignments'):
            assert one[what], f'the demo wrote no {what} address'
            assert one[what].isdisjoint(two[what]), what

        base_addresses = {address for _name, address in DEMO_RENTAL_BORROWERS}
        assert {_untagged(address) for address in one['bookings']} == base_addresses

        one_tag = {_tag(address) for address in one['bookings'] | one['profile']}
        two_tag = {_tag(address) for address in two['bookings'] | two['profile']}
        assert len(one_tag) == 1 and len(two_tag) == 1, (one_tag, two_tag)
        assert '' not in one_tag | two_tag
        assert one_tag != two_tag

        # The seed's own uses read the tagged address, not the bare constant.
        assert one['profile'] <= one['bookings']
        assert one['loan_assignments'] <= one['bookings']

    def test_a_re_seed_keeps_the_addresses_of_the_same_organization(
        self, db_session: Session
    ) -> None:
        org_id, admin_id = _seed_a_demo_organization(db_session, 'Re-seeded demo')
        before = _addresses(db_session, org_id)
        assert before['bookings'], 'the demo wrote no booking addresses'

        # Take the seeded rows away as a demo rebuild does, then seed again.
        clean_seed_data(db_session, org_id)
        seed_organization(db_session, org_id, admin_id, items=1, modules=MODULES)

        after = _addresses(db_session, org_id)
        assert after['bookings'] == before['bookings']
        assert after['profile'] == before['profile']
