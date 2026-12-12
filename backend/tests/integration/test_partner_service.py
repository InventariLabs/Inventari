import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.i18n.service import set_current_lang
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.user import User
from app.schemas.partner import PartnerCreate, PartnerUpdate
from app.services import partner_service


def _make_create(
    name: str = 'Acme Corp',
    type_: str = 'SUPPLIER',
    code: str | None = None,
    **kwargs,
) -> PartnerCreate:
    return PartnerCreate(name=name, type=type_, code=code, **kwargs)


@pytest.mark.integration
class TestPartnerCreate:
    @pytest.mark.asyncio
    async def test_create_partner_returns_partner_with_correct_fields(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data = _make_create()
        partner = await partner_service.create_async(
            real_async_db_session, async_test_household.id, data, async_test_user.id
        )
        assert partner.id is not None
        assert partner.name == 'Acme Corp'
        assert partner.type == 'SUPPLIER'
        assert partner.organization_id == async_test_household.id
        assert partner.created_by == async_test_user.id
        assert partner.is_active is True

    @pytest.mark.asyncio
    async def test_create_partner_with_code(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data = _make_create(code='ACME-001')
        partner = await partner_service.create_async(
            real_async_db_session, async_test_household.id, data, async_test_user.id
        )
        assert partner.code == 'ACME-001'

    @pytest.mark.asyncio
    async def test_create_duplicate_name_type_raises_value_error(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data = _make_create()
        await partner_service.create_async(
            real_async_db_session, async_test_household.id, data, async_test_user.id
        )
        with pytest.raises(ValueError, match='Partner with name'):
            await partner_service.create_async(
                real_async_db_session,
                async_test_household.id,
                data,
                async_test_user.id,
            )

    @pytest.mark.asyncio
    async def test_create_duplicate_code_raises_value_error(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data1 = _make_create(name='First', code='SAME-CODE')
        await partner_service.create_async(
            real_async_db_session, async_test_household.id, data1, async_test_user.id
        )
        data2 = _make_create(name='Second', type_='CUSTOMER', code='SAME-CODE')
        with pytest.raises(ValueError, match='Partner with code'):
            await partner_service.create_async(
                real_async_db_session,
                async_test_household.id,
                data2,
                async_test_user.id,
            )


@pytest.mark.integration
class TestPartnerCreateLostRace:
    """Two creates that both pass the look and meet at the unique key.

    The look is blinded, so the second create reaches the database as it
    would when the first one committed between its look and its write.
    """

    @pytest.fixture(autouse=True)
    def _blind_the_look(self, monkeypatch: pytest.MonkeyPatch):
        async def _nothing_seen(*_args, **_kwargs) -> None:
            return None

        monkeypatch.setattr(partner_service, '_check_unique_async', _nothing_seen)
        monkeypatch.setattr(partner_service, '_check_code_unique_async', _nothing_seen)

    @pytest.mark.asyncio
    async def test_a_lost_race_for_a_name_is_the_ordinary_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data = _make_create(name='Racers')
        org_id = async_test_household.id
        await partner_service.create_async(
            real_async_db_session, org_id, data, async_test_user.id
        )
        with pytest.raises(ServiceRejectionError) as refused:
            await partner_service.create_async(
                real_async_db_session, org_id, data, async_test_user.id
            )
        assert refused.value.key == 'partner_name_exists'

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ('lang', 'word'),
        [('en', 'Supplier'), ('pl', 'Dostawca'), ('de', 'Lieferant')],
    )
    async def test_a_lost_race_names_the_type_in_the_readers_language(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
        lang: str,
        word: str,
    ):
        org_id = async_test_household.id
        data = _make_create(name='Racers')
        await partner_service.create_async(
            real_async_db_session, org_id, data, async_test_user.id
        )
        set_current_lang(lang)  # type: ignore[arg-type]
        try:
            with pytest.raises(ServiceRejectionError) as refused:
                await partner_service.create_async(
                    real_async_db_session, org_id, data, async_test_user.id
                )
        finally:
            set_current_lang(None)
        assert f'"{word}"' in str(refused.value) or f'« {word} »' in str(refused.value)
        assert 'SUPPLIER' not in str(refused.value)

    @pytest.mark.asyncio
    async def test_a_lost_race_for_a_code_is_the_ordinary_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        org_id = async_test_household.id
        await partner_service.create_async(
            real_async_db_session,
            org_id,
            _make_create(name='First', code='RACE-1'),
            async_test_user.id,
        )
        with pytest.raises(ServiceRejectionError) as refused:
            await partner_service.create_async(
                real_async_db_session,
                org_id,
                _make_create(name='Second', code='RACE-1'),
                async_test_user.id,
            )
        assert refused.value.key == 'partner_code_exists'

    @pytest.mark.asyncio
    async def test_the_transaction_stays_usable_after_the_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        org_id = async_test_household.id
        data = _make_create(name='Usable')
        await partner_service.create_async(
            real_async_db_session, org_id, data, async_test_user.id
        )
        with pytest.raises(ServiceRejectionError):
            await partner_service.create_async(
                real_async_db_session, org_id, data, async_test_user.id
            )
        other = await partner_service.create_async(
            real_async_db_session,
            org_id,
            _make_create(name='Another'),
            async_test_user.id,
        )
        assert other.id is not None

    @pytest.mark.asyncio
    async def test_a_lost_race_on_a_rename_is_the_ordinary_refusal(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        org_id = async_test_household.id
        await partner_service.create_async(
            real_async_db_session,
            org_id,
            _make_create(name='Taken'),
            async_test_user.id,
        )
        other = await partner_service.create_async(
            real_async_db_session, org_id, _make_create(name='Free'), async_test_user.id
        )
        with pytest.raises(ServiceRejectionError) as refused:
            await partner_service.update_async(
                real_async_db_session,
                org_id,
                other.id,
                PartnerUpdate(name='Taken'),
                user_id=async_test_user.id,
            )
        assert refused.value.key == 'partner_name_exists'

    @pytest.mark.asyncio
    async def test_the_transaction_stays_usable_after_a_refused_rename(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """The UPDATE belongs inside the savepoint, not before it.

        ``begin_nested`` flushes what is pending before it opens the savepoint,
        so a rename set on the row beforehand ran outside it and the unique
        violation took the whole transaction down.
        """
        org_id = async_test_household.id
        await partner_service.create_async(
            real_async_db_session,
            org_id,
            _make_create(name='Taken'),
            async_test_user.id,
        )
        other = await partner_service.create_async(
            real_async_db_session, org_id, _make_create(name='Free'), async_test_user.id
        )
        other_id = other.id
        with pytest.raises(ServiceRejectionError):
            await partner_service.update_async(
                real_async_db_session,
                org_id,
                other_id,
                PartnerUpdate(name='Taken'),
                user_id=async_test_user.id,
            )
        await real_async_db_session.execute(text('SELECT 1'))
        assert (
            await real_async_db_session.scalar(
                select(Partner.name).where(Partner.id == other_id)
            )
            == 'Free'
        )

    @pytest.mark.asyncio
    async def test_a_code_that_spells_the_constraint_is_not_a_name_clash(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """The refusal follows the constraint hit, not text that holds the row.

        The violation's message quotes the row's values; a code that happens to
        spell the name constraint must still be answered as a code clash.
        """
        org_id = async_test_household.id
        code = 'uq_partner_org_name_type'
        await partner_service.create_async(
            real_async_db_session,
            org_id,
            _make_create(name='First', code=code),
            async_test_user.id,
        )
        with pytest.raises(ServiceRejectionError) as refused:
            await partner_service.create_async(
                real_async_db_session,
                org_id,
                _make_create(name='Second', code=code),
                async_test_user.id,
            )
        assert refused.value.key == 'partner_code_exists'


@pytest.mark.integration
class TestPartnerDuplicateNamesTheType:
    """The refusal says "Supplier", the word on the screen, not ``SUPPLIER``."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ('lang', 'word'),
        [('en', 'Supplier'), ('pl', 'Dostawca'), ('de', 'Lieferant')],
    )
    async def test_the_look_names_the_type_in_the_readers_language(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
        lang: str,
        word: str,
    ):
        org_id = async_test_household.id
        data = _make_create(name='Twice')
        await partner_service.create_async(
            real_async_db_session, org_id, data, async_test_user.id
        )
        set_current_lang(lang)  # type: ignore[arg-type]
        try:
            with pytest.raises(ServiceRejectionError) as refused:
                await partner_service.create_async(
                    real_async_db_session, org_id, data, async_test_user.id
                )
        finally:
            set_current_lang(None)
        assert f'"{word}"' in str(refused.value) or f'« {word} »' in str(refused.value)
        assert 'SUPPLIER' not in str(refused.value)


@pytest.mark.integration
class TestPartnerGet:
    @pytest.mark.asyncio
    async def test_get_respects_org_isolation(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        data = _make_create()
        created = await partner_service.create_async(
            real_async_db_session, async_test_household.id, data, async_test_user.id
        )
        other_org_id = uuid.uuid4()
        result = await partner_service.get_async(
            real_async_db_session, other_org_id, created.id
        )
        assert result is None

    @pytest.mark.asyncio
    async def test_get_with_stats_counts_as_the_list_does(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """One partner read by id carries the counts its list row carries.

        The partner page is opened from a link, with no list row behind it,
        and its tabs show the same numbers the list does: documents that have
        left draft, purchase orders of every status.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.purchase_orders.models import PurchaseOrder
        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Page Partner', type_='BOTH', code='PAGE'),
            async_test_user.id,
        )
        org = async_test_household.id
        user = async_test_user.id
        real_async_db_session.add_all(
            [
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/PG1',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('40.00'),
                    currency='PLN',
                    created_by=user,
                    created_at=datetime(2026, 8, 1, tzinfo=UTC),
                ),
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/PG2',
                    status='DRAFT',
                    partner_id=partner.id,
                    created_by=user,
                ),
                PurchaseOrder(
                    organization_id=org,
                    number='PO/2026/PG1',
                    status='DRAFT',
                    partner_id=partner.id,
                    created_by=user,
                ),
            ]
        )
        await real_async_db_session.flush()

        read = await partner_service.get_with_stats_async(
            real_async_db_session, org, partner.id
        )

        assert read is not None
        assert read.name == 'Page Partner'
        assert read.document_count == 1
        assert read.total_amount == Decimal('40.00')
        assert read.turnover_currency == 'PLN'
        assert read.purchase_order_count == 1
        assert (
            await partner_service.get_with_stats_async(
                real_async_db_session, uuid.uuid4(), partner.id
            )
            is None
        )


async def _seed_partners_async(db: AsyncSession, org_id, user_id):
    """Helper to seed partners via async service for tests."""
    partners = []
    for name, type_, code in [
        ('Alpha Supplier', 'SUPPLIER', 'ALPHA'),
        ('Beta Customer', 'CUSTOMER', 'BETA'),
        ('Gamma Supplier', 'SUPPLIER', 'GAMMA'),
    ]:
        p = await partner_service.create_async(
            db,
            org_id,
            _make_create(name=name, type_=type_, code=code),
            user_id,
        )
        partners.append(p)
    return partners


@pytest.mark.integration
class TestPartnerList:
    @pytest.mark.asyncio
    async def test_list_search_by_code(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await _seed_partners_async(
            real_async_db_session, async_test_household.id, async_test_user.id
        )
        partners, total = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='GAMMA',
            is_active=None,
        )
        assert total == 1
        assert partners[0].code == 'GAMMA'

    @pytest.mark.asyncio
    async def test_list_sort_order_desc(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await _seed_partners_async(
            real_async_db_session, async_test_household.id, async_test_user.id
        )
        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            sort_by='name',
            sort_order='desc',
            is_active=None,
        )
        names = [p.name for p in partners]
        assert names == sorted(names, reverse=True)

    @pytest.mark.asyncio
    async def test_list_attaches_document_stats(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Docs Partner', type_='SUPPLIER', code='DOCS'),
            async_test_user.id,
        )
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Empty Partner', type_='SUPPLIER', code='EMPTY'),
            async_test_user.id,
        )
        real_async_db_session.add_all(
            [
                Document(
                    organization_id=async_test_household.id,
                    type='IN',
                    number='IN/2026/001',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('120.50'),
                    currency='EUR',
                    created_by=async_test_user.id,
                    created_at=datetime(2026, 7, 1, tzinfo=UTC),
                ),
                Document(
                    organization_id=async_test_household.id,
                    type='OUT',
                    number='OUT/2026/002',
                    status='DRAFT',
                    partner_id=partner.id,
                    total_gross=Decimal('999.00'),
                    created_by=async_test_user.id,
                    created_at=datetime(2026, 7, 2, tzinfo=UTC),
                ),
            ]
        )
        await real_async_db_session.flush()

        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='Partner',
            is_active=None,
        )
        by_name = {p.name: p for p in partners}
        stats = by_name['Docs Partner']
        empty = by_name['Empty Partner']
        # DRAFT is excluded from the count; the COMPLETED document drives the
        # count, the turnover and the last-activity date.
        assert stats.document_count == 1
        assert stats.total_amount == Decimal('120.50')
        assert stats.turnover_currency == 'EUR'
        assert stats.last_activity_at == datetime(2026, 7, 1, tzinfo=UTC)
        assert empty.document_count == 0
        assert empty.total_amount is None
        assert empty.turnover_currency is None
        assert empty.last_activity_at is None

    @pytest.mark.asyncio
    async def test_documents_without_value_are_no_turnover_not_mixed_currencies(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='No Value', type_='CUSTOMER', code='NOVAL'),
            async_test_user.id,
        )
        real_async_db_session.add(
            Document(
                organization_id=async_test_household.id,
                type='OUT',
                number='OUT/2026/NV1',
                status='COMPLETED',
                partner_id=partner.id,
                total_gross=None,
                created_by=async_test_user.id,
                created_at=datetime(2026, 7, 1, tzinfo=UTC),
            )
        )
        await real_async_db_session.flush()

        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='No Value',
            is_active=None,
        )
        stats = partners[0]
        assert stats.document_count == 1
        # A document without a value contributes nothing: the turnover is zero,
        # not "unknown" — None is reserved for a sum that mixes currencies.
        assert stats.total_amount == Decimal('0')
        assert stats.turnover_currency is None

    @pytest.mark.asyncio
    async def test_list_attaches_purchase_order_count(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from app.modules.purchase_orders.models import PurchaseOrder

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='PO Partner', type_='SUPPLIER', code='POSRC'),
            async_test_user.id,
        )
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='No PO Partner', type_='SUPPLIER', code='POZERO'),
            async_test_user.id,
        )
        real_async_db_session.add_all(
            [
                PurchaseOrder(
                    organization_id=async_test_household.id,
                    number='PO/2026/001',
                    status='CONFIRMED',
                    partner_id=partner.id,
                    created_by=async_test_user.id,
                ),
                # DRAFT is included on purpose: the sheet link opens the
                # purchase-order list, whose status filter defaults to ALL —
                # unlike document_count, which excludes DRAFT and CANCELLED.
                PurchaseOrder(
                    organization_id=async_test_household.id,
                    number='PO/2026/002',
                    status='DRAFT',
                    partner_id=partner.id,
                    created_by=async_test_user.id,
                ),
            ]
        )
        await real_async_db_session.flush()

        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='PO Partner',
            is_active=None,
        )
        by_name = {p.name: p for p in partners}
        assert by_name['PO Partner'].purchase_order_count == 2
        assert by_name['No PO Partner'].purchase_order_count == 0

    @pytest.mark.asyncio
    async def test_list_turnover_never_mixes_currencies(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Multi Currency', type_='SUPPLIER', code='MULTI'),
            async_test_user.id,
        )
        real_async_db_session.add_all(
            [
                Document(
                    organization_id=async_test_household.id,
                    type='IN',
                    number='IN/2026/M1',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('100.00'),
                    currency='EUR',
                    created_by=async_test_user.id,
                    created_at=datetime(2026, 7, 1, tzinfo=UTC),
                ),
                Document(
                    organization_id=async_test_household.id,
                    type='IN',
                    number='IN/2026/M2',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('200.00'),
                    currency='USD',
                    created_by=async_test_user.id,
                    created_at=datetime(2026, 7, 2, tzinfo=UTC),
                ),
            ]
        )
        await real_async_db_session.flush()

        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='Multi Currency',
            is_active=None,
        )
        assert len(partners) == 1
        stats = partners[0]
        assert stats.document_count == 2
        # Two currencies → no single number; never sum EUR + USD.
        assert stats.total_amount is None
        assert stats.turnover_currency is None
        assert stats.last_activity_at == datetime(2026, 7, 2, tzinfo=UTC)

    @pytest.mark.asyncio
    @pytest.mark.asyncio
    async def test_list_search_by_contact(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            PartnerCreate(
                name='Contact Co', type='SUPPLIER', contact_person='John Doe'
            ),
            async_test_user.id,
        )
        partners, total = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='John',
            is_active=None,
        )
        assert total == 1

    @pytest.mark.asyncio
    async def test_list_search_by_email(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            PartnerCreate(name='Email Co', type='SUPPLIER', email='test@co.com'),
            async_test_user.id,
        )
        partners, total = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            search='test@co',
            is_active=None,
        )
        assert total == 1

    @pytest.mark.asyncio
    async def test_list_sort_by_type(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await _seed_partners_async(
            real_async_db_session, async_test_household.id, async_test_user.id
        )
        partners, _ = await partner_service.list_partners_async(
            real_async_db_session,
            async_test_household.id,
            sort_by='type',
            sort_order='asc',
            is_active=None,
        )
        types = [p.type for p in partners]
        assert types == sorted(types)


@pytest.mark.integration
class TestPartnerTurnoverNet:
    """What the sheet's turnover adds up.

    Only a completed document adds to the turnover and the last activity: its
    goods actually arrived or left. A draft, a document waiting for approval
    or one only confirmed adds nothing, and a cancelled one never counts, but
    every document that has left draft is still listed in the document count,
    the set the Documents tab shows. A receipt from a supplier or a delivery
    to a customer adds; a return of either takes away, and a return of that
    return adds again; a correction keeps the direction of the document it
    corrects and adds the signed difference it records.
    """

    @pytest.mark.asyncio
    async def test_only_a_completed_outflow_adds_to_the_turnover(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """One completed and one confirmed outflow: only the completed adds.

        The customer's issued delivery of 135,22 on 1 July is the turnover and
        the last activity; the confirmed delivery of 125,71 on 2 July and the
        one waiting for approval on 3 July add nothing until their goods leave.
        All three are listed, so the count still matches the Documents tab.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Issued Customer', type_='CUSTOMER', code='ISSUED'),
            async_test_user.id,
        )
        org = async_test_household.id
        user = async_test_user.id
        real_async_db_session.add_all(
            [
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/001',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('135.22'),
                    currency='PLN',
                    created_by=user,
                    created_at=datetime(2026, 7, 1, tzinfo=UTC),
                ),
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/002',
                    status='CONFIRMED',
                    partner_id=partner.id,
                    total_gross=Decimal('125.71'),
                    currency='PLN',
                    created_by=user,
                    created_at=datetime(2026, 7, 2, tzinfo=UTC),
                ),
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/003',
                    status='PENDING_APPROVAL',
                    partner_id=partner.id,
                    total_gross=Decimal('50.00'),
                    currency='PLN',
                    created_by=user,
                    created_at=datetime(2026, 7, 3, tzinfo=UTC),
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, org, partner.id
        )

        assert stats is not None
        assert stats.document_count == 3
        assert stats.total_amount == Decimal('135.22')
        assert stats.turnover_currency == 'PLN'
        assert stats.last_activity_at == datetime(2026, 7, 1, tzinfo=UTC)

    @pytest.mark.asyncio
    async def test_a_partner_with_only_a_confirmed_document_has_no_turnover(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """A confirmed-only partner lists its document but shows no turnover.

        The document count follows the Documents tab, so it is one; the
        turnover is zero with no currency, which the screen prints as a dash
        rather than "multiple currencies", and there is no last activity yet.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Ordered Only', type_='CUSTOMER', code='ORDERED'),
            async_test_user.id,
        )
        real_async_db_session.add(
            Document(
                organization_id=async_test_household.id,
                type='OUT',
                number='OUT/2026/O1',
                status='CONFIRMED',
                partner_id=partner.id,
                total_gross=Decimal('125.71'),
                currency='PLN',
                created_by=async_test_user.id,
                created_at=datetime(2026, 7, 2, tzinfo=UTC),
            )
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 1
        assert stats.total_amount == Decimal(0)
        assert stats.turnover_currency is None
        assert stats.last_activity_at is None

    @pytest.mark.asyncio
    async def test_a_confirmed_document_in_another_currency_does_not_mix_the_total(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """Only completed documents name the turnover's currency.

        The completed delivery is EUR 100; the confirmed one, USD 200, adds
        nothing, so the turnover stays a single EUR amount instead of reading
        as several currencies.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='One Currency', type_='CUSTOMER', code='ONECUR'),
            async_test_user.id,
        )
        org = async_test_household.id
        user = async_test_user.id
        real_async_db_session.add_all(
            [
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/E1',
                    status='COMPLETED',
                    partner_id=partner.id,
                    total_gross=Decimal('100.00'),
                    currency='EUR',
                    created_by=user,
                    created_at=datetime(2026, 7, 1, tzinfo=UTC),
                ),
                Document(
                    organization_id=org,
                    type='OUT',
                    number='OUT/2026/E2',
                    status='CONFIRMED',
                    partner_id=partner.id,
                    total_gross=Decimal('200.00'),
                    currency='USD',
                    created_by=user,
                    created_at=datetime(2026, 7, 2, tzinfo=UTC),
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, org, partner.id
        )

        assert stats is not None
        assert stats.document_count == 2
        assert stats.total_amount == Decimal('100.00')
        assert stats.turnover_currency == 'EUR'
        assert stats.last_activity_at == datetime(2026, 7, 1, tzinfo=UTC)

    @pytest.mark.asyncio
    async def test_a_cancelled_priced_document_leaves_the_count_and_turnover(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.document_workflow_service import cancel_document
        from app.modules.warehouse.models.document import Document

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Cancelled Supplier', type_='SUPPLIER', code='CANCEL'),
            async_test_user.id,
        )
        kept = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/C1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('17400.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        cancelled = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/C2',
            status='CONFIRMED',
            partner_id=partner.id,
            total_gross=Decimal('200.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        real_async_db_session.add_all([kept, cancelled])
        await real_async_db_session.flush()

        await cancel_document(
            real_async_db_session,
            async_test_household.id,
            cancelled.id,
            async_test_user.id,
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 1
        assert stats.total_amount == Decimal('17400.00')
        assert stats.last_activity_at == datetime(2026, 7, 1, tzinfo=UTC)

    @pytest.mark.asyncio
    async def test_a_supplier_return_and_its_reversal_net_the_purchases(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models import Document, DocumentRelation

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Return Supplier', type_='SUPPLIER', code='RETURN'),
            async_test_user.id,
        )
        org = async_test_household.id
        user = async_test_user.id
        first = Document(
            organization_id=org,
            type='IN',
            number='IN/2026/R1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('17400.00'),
            currency='PLN',
            created_by=user,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        second = Document(
            organization_id=org,
            type='IN',
            number='IN/2026/R2',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('38400.00'),
            currency='PLN',
            created_by=user,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        third = Document(
            organization_id=org,
            type='IN',
            number='IN/2026/R3',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('15900.00'),
            currency='PLN',
            created_by=user,
            created_at=datetime(2026, 7, 3, tzinfo=UTC),
        )
        real_async_db_session.add_all([first, second, third])
        await real_async_db_session.flush()

        returned = Document(
            organization_id=org,
            type='OUT',
            number='OUT/2026/R1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('14200.00'),
            currency='PLN',
            created_by=user,
            created_at=datetime(2026, 7, 4, tzinfo=UTC),
        )
        reversal = Document(
            organization_id=org,
            type='CORRECTION',
            number='COR/2026/R1',
            status='COMPLETED',
            partner_id=partner.id,
            corrects_document_id=second.id,
            total_gross=Decimal('-24200.00'),
            currency='PLN',
            created_by=user,
            created_at=datetime(2026, 7, 5, tzinfo=UTC),
        )
        real_async_db_session.add_all([returned, reversal])
        await real_async_db_session.flush()
        real_async_db_session.add_all(
            [
                DocumentRelation(
                    source_document_id=first.id,
                    target_document_id=returned.id,
                    relation_type='returns',
                ),
                DocumentRelation(
                    source_document_id=reversal.id,
                    target_document_id=second.id,
                    relation_type='reverses',
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, org, partner.id
        )

        assert stats is not None
        assert stats.document_count == 5
        # 17 400 + 38 400 + 15 900 - 14 200 (returned) - 24 200 (reversed)
        assert stats.total_amount == Decimal('33300.00')

    @pytest.mark.asyncio
    async def test_a_customer_return_lowers_the_turnover(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models import Document, DocumentRelation

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Returning Customer', type_='CUSTOMER', code='CUST'),
            async_test_user.id,
        )
        delivery = Document(
            organization_id=async_test_household.id,
            type='OUT',
            number='OUT/2026/C1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('1000.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        real_async_db_session.add(delivery)
        await real_async_db_session.flush()
        returned = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/C1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('200.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        real_async_db_session.add(returned)
        await real_async_db_session.flush()
        real_async_db_session.add(
            DocumentRelation(
                source_document_id=delivery.id,
                target_document_id=returned.id,
                relation_type='returns',
            )
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 2
        assert stats.total_amount == Decimal('800.00')

    @pytest.mark.asyncio
    async def test_undo_of_a_return_restores_the_turnover(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """Undo writes a correction of the return, which takes its direction.

        A mistaken return of 4 920,00 against a 12 300,00 receipt leaves
        7 380,00; undoing it adds the return back instead of taking it away a
        second time.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models import Document, DocumentRelation

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Undone Return', type_='SUPPLIER', code='UNDORET'),
            async_test_user.id,
        )
        receipt = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/U1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('12300.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        returned = Document(
            organization_id=async_test_household.id,
            type='OUT',
            number='OUT/2026/U1',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('4920.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        real_async_db_session.add_all([receipt, returned])
        await real_async_db_session.flush()
        undo = Document(
            organization_id=async_test_household.id,
            type='CORRECTION',
            number='COR/2026/U1',
            status='COMPLETED',
            partner_id=partner.id,
            corrects_document_id=returned.id,
            total_gross=Decimal('-4920.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 3, tzinfo=UTC),
        )
        real_async_db_session.add(undo)
        await real_async_db_session.flush()
        real_async_db_session.add_all(
            [
                DocumentRelation(
                    source_document_id=receipt.id,
                    target_document_id=returned.id,
                    relation_type='returns',
                ),
                DocumentRelation(
                    source_document_id=undo.id,
                    target_document_id=returned.id,
                    relation_type='reverses',
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 3
        # 12 300 - 4 920 (returned) + 4 920 (undo of the return)
        assert stats.total_amount == Decimal('12300.00')

    @pytest.mark.asyncio
    async def test_a_correction_of_a_return_follows_the_return_direction(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """A correction of a return keeps the return's direction.

        Correcting a 4 920,00 return by -1 000,00 leaves 3 920,00 returned, so
        the turnover rises by 1 000,00 rather than falling again.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models import Document, DocumentRelation

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Corrected Return', type_='SUPPLIER', code='CORRET'),
            async_test_user.id,
        )
        receipt = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/U2',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('12300.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        returned = Document(
            organization_id=async_test_household.id,
            type='OUT',
            number='OUT/2026/U2',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('4920.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        real_async_db_session.add_all([receipt, returned])
        await real_async_db_session.flush()
        correction = Document(
            organization_id=async_test_household.id,
            type='CORRECTION',
            number='COR/2026/U2',
            status='COMPLETED',
            partner_id=partner.id,
            corrects_document_id=returned.id,
            total_gross=Decimal('-1000.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 3, tzinfo=UTC),
        )
        real_async_db_session.add(correction)
        await real_async_db_session.flush()
        real_async_db_session.add_all(
            [
                DocumentRelation(
                    source_document_id=receipt.id,
                    target_document_id=returned.id,
                    relation_type='returns',
                ),
                DocumentRelation(
                    source_document_id=correction.id,
                    target_document_id=returned.id,
                    relation_type='corrects',
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 3
        # 12 300 - 4 920 (returned) + 1 000 (the return reduced by the delta)
        assert stats.total_amount == Decimal('8380.00')

    @pytest.mark.asyncio
    async def test_a_return_of_a_return_adds_the_turnover_back(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """A return reverses the document it returns, a second time included.

        The second return of 1 200,00 reverses the first return, so it adds
        the goods back to the turnover rather than taking them away again.
        """
        from datetime import UTC, datetime
        from decimal import Decimal

        from app.modules.warehouse.models import Document, DocumentRelation

        partner = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Double Return', type_='SUPPLIER', code='DBLRET'),
            async_test_user.id,
        )
        receipt = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/U3',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('12300.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 1, tzinfo=UTC),
        )
        returned = Document(
            organization_id=async_test_household.id,
            type='OUT',
            number='OUT/2026/U3',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('4920.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 2, tzinfo=UTC),
        )
        real_async_db_session.add_all([receipt, returned])
        await real_async_db_session.flush()
        returned_again = Document(
            organization_id=async_test_household.id,
            type='IN',
            number='IN/2026/U3B',
            status='COMPLETED',
            partner_id=partner.id,
            total_gross=Decimal('1200.00'),
            currency='PLN',
            created_by=async_test_user.id,
            created_at=datetime(2026, 7, 3, tzinfo=UTC),
        )
        real_async_db_session.add(returned_again)
        await real_async_db_session.flush()
        real_async_db_session.add_all(
            [
                DocumentRelation(
                    source_document_id=receipt.id,
                    target_document_id=returned.id,
                    relation_type='returns',
                ),
                DocumentRelation(
                    source_document_id=returned.id,
                    target_document_id=returned_again.id,
                    relation_type='returns',
                ),
            ]
        )
        await real_async_db_session.flush()

        stats = await partner_service.get_with_stats_async(
            real_async_db_session, async_test_household.id, partner.id
        )

        assert stats is not None
        assert stats.document_count == 3
        # 12 300 - 4 920 (returned) + 1 200 (return of the return)
        assert stats.total_amount == Decimal('8580.00')


@pytest.mark.integration
class TestPartnerUpdate:
    @pytest.mark.asyncio
    async def test_update_noop_returns_partner(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        created = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(),
            async_test_user.id,
        )
        updated = await partner_service.update_async(
            real_async_db_session,
            async_test_household.id,
            created.id,
            PartnerUpdate(),
        )
        assert updated is not None
        assert updated.id == created.id
        assert updated.name == created.name

    @pytest.mark.asyncio
    async def test_update_name_to_duplicate_raises_value_error(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='First'),
            async_test_user.id,
        )
        second = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Second'),
            async_test_user.id,
        )
        with pytest.raises(ValueError, match='Partner with name'):
            await partner_service.update_async(
                real_async_db_session,
                async_test_household.id,
                second.id,
                PartnerUpdate(name='First'),
            )

    @pytest.mark.asyncio
    async def test_update_code_to_duplicate_raises_value_error(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='First', code='CODE-A'),
            async_test_user.id,
        )
        second = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Second', code='CODE-B'),
            async_test_user.id,
        )
        with pytest.raises(ValueError, match='Partner with code'):
            await partner_service.update_async(
                real_async_db_session,
                async_test_household.id,
                second.id,
                PartnerUpdate(code='CODE-A'),
            )

    @pytest.mark.asyncio
    async def test_update_type_change_triggers_uniqueness_check(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Same', type_='SUPPLIER'),
            async_test_user.id,
        )
        p2 = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(name='Same', type_='CUSTOMER'),
            async_test_user.id,
        )
        with pytest.raises(ValueError, match='Partner with name'):
            await partner_service.update_async(
                real_async_db_session,
                async_test_household.id,
                p2.id,
                PartnerUpdate(type='SUPPLIER'),
            )

    @pytest.mark.asyncio
    async def test_update_code_no_change_does_not_trigger_check(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        created = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(code='KEEP-ME'),
            async_test_user.id,
        )
        updated = await partner_service.update_async(
            real_async_db_session,
            async_test_household.id,
            created.id,
            PartnerUpdate(notes='just notes'),
        )
        assert updated is not None
        assert updated.code == 'KEEP-ME'


@pytest.mark.integration
class TestPartnerActivate:
    @pytest.mark.asyncio
    async def test_activate_nonexistent_returns_none(
        self,
        real_async_db_session: AsyncSession,
        async_test_household: Organization,
    ):
        result = await partner_service.activate_async(
            real_async_db_session, async_test_household.id, uuid.uuid4()
        )
        assert result is None


@pytest.mark.integration
class TestPartnerDelete:
    @pytest.mark.asyncio
    async def test_delete_partner_nonexistent_returns_false(
        self,
        real_async_db_session: AsyncSession,
        async_test_household: Organization,
    ):
        result = await partner_service.delete_async(
            real_async_db_session, async_test_household.id, uuid.uuid4()
        )
        assert result is False

    @pytest.mark.asyncio
    async def test_delete_blocked_when_open_purchase_order_exists(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """PA-1: partner deletion must be blocked when open POs reference it."""
        from app.modules.purchase_orders.models import PurchaseOrder

        created = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(),
            async_test_user.id,
        )
        po = PurchaseOrder(
            organization_id=async_test_household.id,
            number='PO/2026/9999',
            status='CONFIRMED',
            partner_id=created.id,
            currency='PLN',
            created_by=async_test_user.id,
        )
        real_async_db_session.add(po)
        await real_async_db_session.flush()

        with pytest.raises(ValueError, match='open purchase order'):
            await partner_service.delete_async(
                real_async_db_session, async_test_household.id, created.id
            )

    @pytest.mark.asyncio
    async def test_delete_allowed_when_po_completed_or_cancelled(
        self,
        real_async_db_session: AsyncSession,
        async_test_user: User,
        async_test_household: Organization,
    ):
        """PA-1: COMPLETED and CANCELLED POs do not block deletion."""
        from app.modules.purchase_orders.models import PurchaseOrder

        created = await partner_service.create_async(
            real_async_db_session,
            async_test_household.id,
            _make_create(),
            async_test_user.id,
        )
        for status, num in [
            ('COMPLETED', 'PO/2026/C001'),
            ('CANCELLED', 'PO/2026/C002'),
        ]:
            real_async_db_session.add(
                PurchaseOrder(
                    organization_id=async_test_household.id,
                    number=num,
                    status=status,
                    partner_id=created.id,
                    currency='PLN',
                    created_by=async_test_user.id,
                )
            )
        await real_async_db_session.flush()

        result = await partner_service.delete_async(
            real_async_db_session, async_test_household.id, created.id
        )
        assert result is True
