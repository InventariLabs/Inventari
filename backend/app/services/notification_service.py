import json
from collections import defaultdict
from collections.abc import Mapping
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Select, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import NotificationDedupKey, NotificationDTO
from app.core.db_utils import paginate_async
from app.core.logging import get_logger
from app.core.utils import isoformat_or_none
from app.models.notification import Notification
from app.models.user import User

logger = get_logger(__name__)

#: Notification copy as the public facade takes it: one string, or a language
#: table resolved per recipient (the facade documents the contract).
LocalizedText = str | Mapping[str, str]


def in_language(text: LocalizedText, lang: str | None) -> str:
    if isinstance(text, str):
        return text
    return text.get(lang or 'en', text['en'])


class NotificationService:
    @staticmethod
    def _for_user(user_id: UUID, unread_only: bool) -> Select[tuple[Notification]]:
        query = select(Notification).where(Notification.user_id == user_id)
        if unread_only:
            query = query.where(Notification.is_read.is_(False))
        return query.order_by(Notification.created_at.desc(), Notification.id)

    @staticmethod
    async def list_for_user_async(
        db: AsyncSession,
        user_id: UUID,
        unread_only: bool = False,
        offset: int = 0,
        limit: int = 50,
    ) -> list[Notification]:
        """Return notifications for *user_id* ordered newest first."""
        query = NotificationService._for_user(user_id, unread_only)
        result = await db.scalars(query.offset(offset).limit(limit))
        return list(result.all())

    @staticmethod
    async def page_for_user_async(
        db: AsyncSession,
        user_id: UUID,
        *,
        unread_only: bool = False,
        offset: int = 0,
        limit: int = 50,
    ) -> tuple[list[Notification], int]:
        """One page of *user_id*'s notifications, newest first, and their count."""
        query = NotificationService._for_user(user_id, unread_only)
        return await paginate_async(db, query, limit=limit, offset=offset)

    @staticmethod
    async def get_by_id_for_user_async(
        db: AsyncSession, notification_id: UUID, user_id: UUID
    ) -> Notification | None:
        """Return a single notification by ID scoped to *user_id*, or ``None``."""
        result = await db.scalar(
            select(Notification).where(
                Notification.id == notification_id,
                Notification.user_id == user_id,
            )
        )
        return result

    @staticmethod
    async def create_notification_async(
        db: AsyncSession,
        user_id: UUID,
        title: str,
        content: str,
        type: str = 'info',
        link: str | None = None,
        meta_data: dict[str, Any] | None = None,
    ) -> Notification | None:
        """Persist a new in-app notification row.

        Does NOT publish to Redis — that is the caller's responsibility, after
        ``db.commit()`` so subscribers see the row before being notified.
        Use ``core_api.notifications.publish_async`` to fan out.
        """
        try:
            notification = Notification(
                user_id=user_id,
                title=title,
                content=content,
                type=type,
                link=link,
                meta_data=meta_data,
            )
            db.add(notification)
            await db.flush()
        except SQLAlchemyError as e:
            logger.error(f'Failed to create notification (async): {e}')
            return None

        return notification

    @staticmethod
    async def create_notifications_batch_async(
        db: AsyncSession,
        user_ids: list[UUID],
        title: str,
        content: str,
        type: str = 'info',
        link: str | None = None,
        meta_data: dict[str, Any] | None = None,
    ) -> list[Notification]:
        """Persist one notification per *user_ids* in a single flush.

        All fields carry Python-side defaults, so no refresh is needed.
        Any ``SQLAlchemyError`` aborts the batch.
        """
        if not user_ids:
            return []
        notifications = [
            Notification(
                user_id=user_id,
                title=title,
                content=content,
                type=type,
                link=link,
                meta_data=meta_data,
            )
            for user_id in user_ids
        ]
        try:
            db.add_all(notifications)
            await db.flush()
        except SQLAlchemyError as e:
            logger.error(f'Failed to create notifications (async): {e}')
            return []
        return notifications

    @staticmethod
    async def notify_superusers_async(
        db: AsyncSession,
        title: LocalizedText,
        content: LocalizedText,
        type: str = 'info',
        link: str | None = None,
        meta_data: dict[str, Any] | None = None,
        exclude_user_id: UUID | None = None,
    ) -> list[Notification]:
        """Persist in-app notifications for the instance's active superusers.

        For what belongs to no organization (a request for access): only
        superusers can act on it, so organization admins are not told.
        ``exclude_user_id`` leaves out whoever performed the act. ``title`` and
        ``content`` accept a language table, resolved per superuser. Callers
        commit, then call ``core_api.notifications.publish_async``.
        """
        query = select(User.id, User.preferred_language).where(
            User.is_superuser.is_(True), User.is_active.is_(True)
        )
        if exclude_user_id is not None:
            query = query.where(User.id != exclude_user_id)
        by_language: dict[str, list[UUID]] = defaultdict(list)
        for user_id, language in (await db.execute(query)).all():
            by_language[language or 'en'].append(user_id)
        created: list[Notification] = []
        for lang, user_ids in by_language.items():
            created.extend(
                await NotificationService.create_notifications_batch_async(
                    db,
                    user_ids,
                    title=in_language(title, lang),
                    content=in_language(content, lang),
                    type=type,
                    link=link,
                    meta_data=meta_data,
                )
            )
        return created

    @staticmethod
    async def exists_unread_by_meta_async(
        db: AsyncSession,
        organization_id: UUID | None,
        key: NotificationDedupKey,
        since: datetime,
    ) -> bool:
        """Whether an unread notification with this dedup key (``meta_data['type']``
        and ``meta_data[key.ref_key]``) was created at or after ``since``.

        ``organization_id=None`` asks among the instance's superusers.
        """
        audience = (
            User.is_superuser.is_(True)
            if organization_id is None
            else User.organization_id == organization_id
        )
        stmt = (
            select(Notification.id)
            .join(User, Notification.user_id == User.id)
            .where(
                audience,
                Notification.is_read.is_(False),
                Notification.created_at >= since,
                Notification.meta_data['type'].as_string() == key.meta_type,
                Notification.meta_data[key.ref_key].as_string() == key.ref_id,
            )
            .limit(1)
        )
        return (await db.execute(stmt)).first() is not None

    @staticmethod
    async def lookup_user_org_ids_async(
        db: AsyncSession, user_ids: list[UUID]
    ) -> dict[UUID, UUID | None]:
        """Map user ids to organization ids for the WS publish fan-out; deleted
        users are omitted. Here so the public API need not import the User model.
        """
        if not user_ids:
            return {}
        rows = (
            await db.execute(
                select(User.id, User.organization_id).where(User.id.in_(user_ids))
            )
        ).all()
        return {row.id: row.organization_id for row in rows}

    @staticmethod
    def to_dto(notification: Notification) -> NotificationDTO:
        """Convert a Notification ORM row to the public DTO."""
        from app.core.contracts import NotificationDTO

        return NotificationDTO.model_validate(notification)

    @staticmethod
    async def update_notification_async(
        db: AsyncSession, notification: Notification, is_read: bool
    ) -> Notification:
        """Async: update notification read status."""
        notification.is_read = is_read
        await db.flush()
        await db.refresh(notification)
        return notification

    @staticmethod
    async def mark_all_read_async(db: AsyncSession, user_id: UUID) -> None:
        """Async: mark all notifications as read for a user."""
        await db.execute(
            update(Notification)
            .where(Notification.user_id == user_id, Notification.is_read.is_(False))
            .values({'is_read': True})
        )
        await db.flush()

    @staticmethod
    async def mark_read_by_meta_async(
        db: AsyncSession, organization_id: UUID, ref_key: str, ref_id: str
    ) -> int:
        """Mark the organization's unread notifications about one record read.

        ``meta_data[ref_key]`` names the record; once it settles they have nothing
        left to ask. Returns the number changed.
        """
        org_users = select(User.id).where(User.organization_id == organization_id)
        result = await db.execute(
            update(Notification)
            .where(
                Notification.user_id.in_(org_users),
                Notification.is_read.is_(False),
                Notification.meta_data[ref_key].as_string() == ref_id,
            )
            .values({'is_read': True})
        )
        await db.flush()
        return int(getattr(result, 'rowcount', 0) or 0)

    @staticmethod
    async def delete_notification_async(
        db: AsyncSession, notification: Notification
    ) -> None:
        """Async: delete a notification."""
        await db.delete(notification)
        await db.flush()

    @staticmethod
    async def publish_async(
        db: AsyncSession,
        notifications: NotificationDTO | list[NotificationDTO] | None,
    ) -> None:
        """Publish already-committed notifications to the WS hub via Redis, on one
        channel per recipient. Failures are logged, not raised: the row is stored
        and the frontend refetches on its next poll.
        """
        if not notifications:
            return
        items: list[NotificationDTO] = (
            list(notifications) if isinstance(notifications, list) else [notifications]
        )
        try:
            from app.core.events import event_bus

            redis_client = event_bus.redis
            if redis_client is None:
                return

            user_ids = [UUID(str(n.user_id)) for n in items]
            org_ids_by_user = await NotificationService.lookup_user_org_ids_async(
                db, user_ids
            )

            for n in items:
                org_id = org_ids_by_user.get(UUID(str(n.user_id)))
                if org_id is None:
                    continue
                payload = {
                    'id': str(n.id),
                    'user_id': str(n.user_id),
                    'title': n.title,
                    'content': n.content,
                    'type': n.type,
                    'link': n.link,
                    'is_read': n.is_read,
                    'created_at': isoformat_or_none(n.created_at),
                }
                await redis_client.publish(
                    f'notifications:user:{n.user_id}',
                    json.dumps(payload),
                )
        except Exception as exc:  # noqa: BLE001 — WS fanout is best-effort
            logger.warning(
                '[Notifications] Failed to publish %d notification(s): %s',
                len(items),
                exc,
            )

    @staticmethod
    async def notify_org_admins_async(
        db: AsyncSession,
        organization_id: UUID,
        title: LocalizedText,
        content: LocalizedText,
        notification_type: str = 'info',
        link: str | None = None,
        meta_data: dict[str, Any] | None = None,
    ) -> list[NotificationDTO]:
        """Notify every member who administers *organization_id*, custom roles
        included (``permissions_service.administrators_async``).

        ``title`` and ``content`` accept a language table, resolved by
        ``preferred_language``. Returns the persisted notifications to pass to
        ``publish_async`` after the caller's ``db.commit()``.
        """
        from app.services.user_service import UserService

        admins = await UserService.get_organization_admins_async(db, organization_id)

        if not admins:
            logger.debug(
                'notify_org_admins_async: no admins found for organization %s',
                organization_id,
            )
            return []

        by_language: dict[str, list[UUID]] = defaultdict(list)
        for admin in admins:
            by_language[admin.preferred_language or 'en'].append(admin.id)

        created = []
        for lang, user_ids in by_language.items():
            created.extend(
                await NotificationService.create_notifications_batch_async(
                    db,
                    user_ids,
                    in_language(title, lang),
                    in_language(content, lang),
                    notification_type,
                    link,
                    meta_data,
                )
            )
        return [NotificationService.to_dto(n) for n in created]


notification_service = NotificationService()
