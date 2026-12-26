from __future__ import annotations

from collections.abc import Collection, Iterable
from datetime import datetime
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO, StorageDTO
from app.core.public_api._access import reads, writes
from app.services._stock_quant_query import record_availability_async
from app.services.storage._partners import shelves_of_zones_async
from app.services.storage._queries import (
    get_storages_async,
    list_storages_by_ids_async,
)
from app.services.storage_query_service import location_paths_async


class CoreStoragesAPI:
    """Public Core API for module-safe location access."""

    @reads
    def label_caption(self, storage: StorageDTO) -> str | None:
        """The text under the QR code of this location's label.

        The description (or the name) when the location's setting shows it, None
        otherwise.
        """
        from app.services.storage._labels import (
            label_shows_description,
            storage_label_caption,
        )

        return storage_label_caption(storage, label_shows_description(storage))

    @reads
    async def get_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
    ) -> StorageDTO | None:
        from app.services.storage._queries import get_storage_async

        storage = await get_storage_async(db, organization_id, storage_id)
        if storage is None:
            return None
        return StorageDTO.model_validate(storage)

    @reads
    async def find_by_scanned_code_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        code: str,
    ) -> StorageDTO | None:
        """The location a scanned code names (its own code or its label's), or ``None``.

        Read-only: no scan is counted against the label.
        """
        from app.services.storage._queries import find_by_scanned_code_async

        loc = await find_by_scanned_code_async(db, organization_id, code)
        if loc is None:
            return None
        return StorageDTO.model_validate(loc)

    @reads
    async def scannable_code_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
    ) -> str | None:
        """The code that names *storage_id* when scanned — its own, or its label's."""
        from app.services.storage._queries import scannable_code_async

        return await scannable_code_async(db, organization_id, storage_id)

    @reads
    async def find_by_context_tag_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        context_tag: str,
    ) -> StorageDTO | None:
        from app.services.storage._queries import find_by_context_tag_async

        loc = await find_by_context_tag_async(db, organization_id, context_tag)
        if loc is None:
            return None
        return StorageDTO.model_validate(loc)

    @reads
    async def list_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        context_tag: str | None = None,
        usage: str | None = None,
        limit: int = 200,
        offset: int = 0,
        hidden_tags: set[str] | None = None,
    ) -> list[StorageDTO]:
        """One page of the locations in name order, archived ones left out.

        ``hidden_tags`` (``module_sdk.hidden_module_tags_async``) leaves out
        the places a general list hides.
        """
        from app.services.storage._queries import list_storages_async

        storages = await list_storages_async(
            db,
            organization_id,
            context_tag=context_tag,
            usage=usage,
            limit=limit,
            offset=offset,
            hidden_tags=hidden_tags,
        )
        return [StorageDTO.model_validate(s) for s in storages]

    @writes
    async def create_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        name: str,
        user_id: UUID,
        description: str | None = None,
        behavior_mode: str | None = None,
        context_tag: str | None = None,
        usage: str | None = None,
        parent_id: UUID | None = None,
    ) -> StorageDTO:
        """Create a storage location. Runs interceptors and emits events.

        ``parent_id`` places it inside another location of the same organization,
        validated as on the API's own create.
        """
        from app.core.contracts import UserContextDTO
        from app.schemas.storage_location import StorageLocationCreate

        storage_in = StorageLocationCreate(
            name=name,
            description=description,
            behavior_mode=behavior_mode,
            context_tag=context_tag,
            usage=usage,
            parent_id=parent_id,
        )
        user = UserContextDTO(id=user_id, organization_id=organization_id)

        from app.services.storage._writes import create_storage

        storage = await create_storage(db=db, storage_in=storage_in, user=user)
        return StorageDTO.model_validate(storage)

    @reads
    async def list_storage_ids_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> list[UUID]:
        """Return just the IDs of storage locations for *organization_id*."""
        from app.services.storage._queries import list_storage_ids_async

        return await list_storage_ids_async(db, organization_id)

    @reads
    async def get_with_type_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
    ) -> StorageDTO | None:
        """Return a storage location with eager-loaded storage_type, or ``None``."""
        from app.services.storage._queries import get_storage_with_type_async

        storage = await get_storage_with_type_async(db, organization_id, storage_id)
        return StorageDTO.model_validate(storage) if storage else None

    @reads
    async def item_counts_by_location_async(
        self, db: AsyncSession, organization_id: UUID, storage_ids: list[UUID]
    ) -> dict[UUID, int]:
        """Return {storage_id: count} for non-deleted items in those storages."""
        from app.services.storage._queries import item_counts_by_location_async

        return await item_counts_by_location_async(db, organization_id, storage_ids)

    @reads
    async def item_counts_naming_locations_async(
        self, db: AsyncSession, organization_id: UUID, storage_ids: list[UUID]
    ) -> dict[UUID, int]:
        """Return {storage_id: count} for the records that name that location.

        A record names its home and, while a module has placed it elsewhere, that place
        too. A delete is refused on this number, because it would strand the record or
        the placement.
        """
        from app.services.storage._queries import (
            item_counts_naming_locations_async,
        )

        return await item_counts_naming_locations_async(
            db, organization_id, storage_ids
        )

    @reads
    async def list_items_in_location_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
        *,
        include_inside: bool = False,
        limit: int | None = None,
        offset: int = 0,
        claimed_tags: set[str] | None = None,
        with_availability: bool = False,
    ) -> list[ItemDTO]:
        """List non-deleted items in *storage_id* ordered by expiry ascending.

        ``include_inside`` adds the items of every place below it. ``claimed_tags``
        leaves out the records those context tags claim. ``with_availability`` splits
        each group's reservations across its records and fills what is reserved and what
        is free.
        """
        from app.services.storage._queries import list_items_in_location_async

        items = await list_items_in_location_async(
            db,
            organization_id,
            storage_id,
            include_inside=include_inside,
            limit=limit,
            offset=offset,
            claimed_tags=claimed_tags,
        )
        figures = (
            await record_availability_async(db, organization_id, items)
            if with_availability
            else {}
        )
        dtos: list[ItemDTO] = []
        for item in items:
            dto = ItemDTO.model_validate(item)
            dto.lot_name = item.lot.name if item.lot is not None else None
            if item.id in figures:
                reserved, available = figures[item.id]
                dto.reserved_quantity = reserved
                dto.available_quantity = available
            dtos.append(dto)
        return dtos

    @reads
    async def count_items_in_location_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
        *,
        claimed_tags: set[str] | None = None,
    ) -> int:
        """Count non-deleted items in *storage_id* (minus ``claimed_tags``' records)."""
        from app.services.storage._queries import count_items_in_location_async

        return await count_items_in_location_async(
            db, organization_id, storage_id, claimed_tags=claimed_tags
        )

    @reads
    async def count_items_in_subtree_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
        *,
        claimed_tags: set[str] | None = None,
    ) -> int:
        """Count non-deleted items in *storage_id* and all its descendants."""
        from app.services.storage._queries import count_items_in_subtree_async

        return await count_items_in_subtree_async(
            db, organization_id, storage_id, claimed_tags=claimed_tags
        )

    @reads
    async def descendant_ids_async(
        self, db: AsyncSession, organization_id: UUID, storage_id: UUID
    ) -> list[UUID]:
        """All storage ids below *storage_id* (excludes the node itself).

        A document often names a zone rather than a shelf; a caller that wants the whole
        subtree prepends the node.
        """
        from app.services.storage._queries import descendant_ids_async

        return await descendant_ids_async(db, organization_id, storage_id)

    @reads
    async def partner_of_place_async(
        self, db: AsyncSession, organization_id: UUID, storage_id: UUID
    ) -> UUID | None:
        """The partner *storage_id* stands at — its own or the nearest above — or None.

        Goods there stay the organization's stock but are offered to nobody else, so
        sending them out has to ask whom they may go to.
        """
        from app.services.storage._partners import partner_of_place_async

        return await partner_of_place_async(db, organization_id, storage_id)

    @reads
    async def places_of_partner_async(
        self, db: AsyncSession, organization_id: UUID, partner_id: UUID
    ) -> list[UUID]:
        """The places at *partner_id*: those that name it and every place below."""
        from app.services.storage._partners import places_of_partner_async

        return await places_of_partner_async(db, organization_id, partner_id)

    @reads
    async def partner_by_place_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> dict[UUID, UUID]:
        """Every place of the organization at a partner, and the partner it is at.

        A place stands at its own partner or at that of the nearest place above that
        names one; a place at none is absent.
        """
        from app.services.storage._partners import partner_by_place_async

        return await partner_by_place_async(db, organization_id)

    @reads
    async def zone_shelves_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        zone_id: UUID,
        *,
        serving_partner_id: UUID | None = None,
    ) -> list[UUID]:
        """The zone and the places below it a draw from the zone may take from.

        The zone comes first. A place that stands at a partner is left out unless the
        zone stands at that partner too, or the draw serves it (*serving_partner_id*):
        goods held at a café do not go to the next customer.
        """
        from app.services.storage._partners import zone_shelves_async

        return await zone_shelves_async(
            db, organization_id, zone_id, serving_partner_id=serving_partner_id
        )

    @reads
    async def shelves_of_zones_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        draws: Collection[tuple[UUID, UUID | None]],
    ) -> dict[tuple[UUID, UUID | None], list[UUID]]:
        """:meth:`zone_shelves_async` for many draws at once.

        Each draw is its zone and the partner it serves, and keys its answer.
        """
        return await shelves_of_zones_async(db, organization_id, draws)

    @reads
    async def subtree_epochs_async(
        self, db: AsyncSession, organization_id: UUID, storage_id: UUID
    ) -> list[tuple[datetime | None, datetime | None, list[UUID]]] | None:
        """What stood in and below *storage_id* over time, or None for always today's.

        Each entry is ``(start, end, ids)``: the location and everything below it from
        *start* (inclusive, None for the beginning) to *end* (exclusive, None for now),
        between two physical moves. A shelf carried elsewhere keeps its id, so a record
        dated before the move must be read against the stretch it was made in.
        """
        from app.services.storage._relocation import subtree_epochs_async

        return await subtree_epochs_async(db, organization_id, storage_id)

    @reads
    async def held_back_async(
        self, db: AsyncSession, organization_id: UUID
    ) -> dict[UUID, str]:
        """Every location goods are not kept in, with why: a receiving area or a
        quarantine location a module set apart, and everything inside it.

        The reason is a short code (``receiving``, ``quarantine``). A flow that takes a
        destination for goods it means to keep there must refuse these.
        """
        from app.core.held_back_locations import held_back_locations_async

        return await held_back_locations_async(db, organization_id)

    @reads
    async def list_holding_stock_with_ancestors_async(
        self, db: AsyncSession, organization_id: UUID, *, usage: str = 'internal'
    ) -> list[StorageDTO]:
        """The locations of *usage* holding a live record, with the chains above them.

        Ordered by name; empty locations are not read, except as an ancestor of a
        holder.
        """
        from app.services.storage._queries import (
            list_holding_stock_with_ancestors_async as _list,
        )

        rows = await _list(db, organization_id, usage=usage)
        return [StorageDTO.model_validate(s) for s in rows]

    @reads
    async def get_many_async(
        self, db: AsyncSession, organization_id: UUID, storage_ids: Iterable[UUID]
    ) -> dict[UUID, StorageDTO]:
        """Many locations by id in one query, archived ones included.

        Keyed by id; unknown ids are left out.
        """
        rows = await get_storages_async(db, organization_id, storage_ids)
        return {row.id: StorageDTO.model_validate(row) for row in rows}

    @reads
    async def list_by_ids_async(
        self, db: AsyncSession, organization_id: UUID, storage_ids: Iterable[UUID]
    ) -> list[StorageDTO]:
        """The named locations that exist and are not archived, ordered by name."""
        rows = await list_storages_by_ids_async(db, organization_id, storage_ids)
        return [StorageDTO.model_validate(s) for s in rows]

    @reads
    async def paths_async(
        self, db: AsyncSession, organization_id: UUID, storage_ids: Iterable[UUID]
    ) -> dict[UUID, str]:
        """Each named location's full path, as the screens write it.

        Ids of archived locations, and of another organization's, are absent.
        """
        rows = await list_storages_by_ids_async(db, organization_id, storage_ids)
        return await location_paths_async(db, organization_id, rows)

    @reads
    async def subtree_and_ancestors_async(
        self, db: AsyncSession, organization_id: UUID, storage_id: UUID
    ) -> tuple[list[StorageDTO], list[StorageDTO]]:
        """``(subtree, ancestors)`` of a location, without reading the rest of the tree.

        The subtree starts with the location itself; the ancestors run nearest first. A
        missing or archived location answers ``([], [])``.
        """
        from app.services.storage._queries import subtree_and_ancestors_async

        subtree, ancestors = await subtree_and_ancestors_async(
            db, organization_id, storage_id
        )
        return (
            [StorageDTO.model_validate(s) for s in subtree],
            [StorageDTO.model_validate(s) for s in ancestors],
        )

    @reads
    async def count_expiring_soon_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        storage_id: UUID,
        *,
        days: int = 7,
        hidden_tags: set[str] | None = None,
    ) -> int:
        """Count non-deleted items in *storage_id* expiring within *days*.

        Only ``expiry_date`` counts; vertical-specific dates live in ``Item.meta_data``.
        """
        from app.services.storage._queries import count_expiring_soon_async

        return await count_expiring_soon_async(
            db, organization_id, storage_id, days=days, hidden_tags=hidden_tags
        )
