"""Notices about approval requests: in-app with a push, and by e-mail.

Every channel is best-effort: a notice that fails must never fail or roll back
the request or decision it is about.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from decimal import Decimal
from html import escape
from typing import TYPE_CHECKING, Any
from uuid import UUID

from babel.numbers import format_currency, format_decimal
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserDTO
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.public_api.users import UserProfileDTO

from ._audit import people_names_async
from ._services_solvability import (
    APPROVE_GRANT,
    NAMED_APPROVERS_CANNOT_DECIDE,
    cannot_be_decided_reason,
    deciders_async,
    named_approvers,
    stage_label,
)
from .models import OPEN_STATUSES
from .target_scopes import describe_scope_async
from .target_summaries import get_target_summary_provider
from .target_types import REQUESTING_TARGET_TYPES

if TYPE_CHECKING:
    from .models import ApprovalRequest

logger = get_logger(__name__)

# Both open states: ``PENDING`` alone would hide every request part-way through
# a multi-stage workflow.
QUEUE_LINK = '/approvals?status=PENDING,IN_PROGRESS'

_NOTIFY_TITLE: dict[str, str] = {
    'en': 'New approval request',
    'pl': 'Nowy wniosek o akceptację',
    'de': 'Neue Genehmigungsanfrage',
    'fr': "Nouvelle demande d'approbation",
    'es': 'Nueva solicitud de aprobación',
    'pt': 'Nova solicitação de aprovação',
}
_NOTIFY_CONTENT: dict[str, str] = {
    'en': 'An approval request is waiting for your decision.',
    'pl': 'Wniosek o akceptację czeka na Twoją decyzję.',
    'de': 'Eine Genehmigungsanfrage wartet auf Ihre Entscheidung.',
    'fr': "Une demande d'approbation attend votre décision.",
    'es': 'Una solicitud de aprobación espera su decisión.',
    'pt': 'Uma solicitação de aprovação aguarda a sua decisão.',
}
# Named, so that two requests from one person do not read alike.
_NOTIFY_TITLE_NAMED: dict[str, str] = {
    'en': 'New approval request: {number}',
    'pl': 'Nowy wniosek o akceptację: {number}',
    'de': 'Neue Genehmigungsanfrage: {number}',
    'fr': "Nouvelle demande d'approbation : {number}",
    'es': 'Nueva solicitud de aprobación: {number}',
    'pt': 'Nova solicitação de aprovação: {number}',
}
_NOTIFY_CONTENT_NAMED: dict[str, str] = {
    'en': 'Request from {requester}: {target}. It is waiting for your decision.',
    'pl': 'Wniosek od {requester}: {target}. Czeka na Twoją decyzję.',
    'de': 'Anfrage von {requester}: {target}. Sie wartet auf Ihre Entscheidung.',
    'fr': 'Demande de {requester} : {target}. Elle attend votre décision.',
    'es': 'Solicitud de {requester}: {target}. Espera su decisión.',
    'pt': 'Solicitação de {requester}: {target}. Aguarda a sua decisão.',
}
# The amount a summary reports is net, the side the approval threshold is on.
_NET_AMOUNT: dict[str, str] = {
    'en': '{amount} net',
    'pl': '{amount} netto',
    'de': '{amount} netto',
    'fr': '{amount} HT',
    'es': '{amount} neto',
    'pt': '{amount} líquido',
}
_OPEN_QUEUE: dict[str, str] = {
    'en': 'Open the approval queue',
    'pl': 'Otwórz kolejkę akceptacji',
    'de': 'Genehmigungswarteschlange öffnen',
    'fr': 'Ouvrir la file approbation',
    'es': 'Abrir la cola de aprobaciones',
    'pt': 'Abrir a fila de aprovações',
}


def _loc(table: dict[str, str], lang: str) -> str:
    return table.get(lang, table['en'])


def _money(value: Decimal, currency: str | None, lang: str) -> str:
    """The amount as the queue card writes it, in the recipient's language."""
    locale = lang.replace('-', '_')
    if currency:
        return format_currency(value, currency, locale=locale)
    return format_decimal(value, format='#,##0.00', locale=locale)


@dataclass(frozen=True)
class _RequestFacts:
    """What the notice names: who asked, and what the request stands before."""

    requester: str | None
    number: str | None
    amount: Decimal | None
    currency: str | None

    def title(self, lang: str) -> str:
        if not self.number:
            return _loc(_NOTIFY_TITLE, lang)
        return _loc(_NOTIFY_TITLE_NAMED, lang).format(number=self.number)

    def content(self, lang: str) -> str:
        if not self.requester or not self.number:
            return _loc(_NOTIFY_CONTENT, lang)
        target = self.number
        if self.amount is not None:
            amount = _money(self.amount, self.currency, lang)
            target += f', {_loc(_NET_AMOUNT, lang).format(amount=amount)}'
        return _loc(_NOTIFY_CONTENT_NAMED, lang).format(
            requester=self.requester, target=target
        )


async def _request_facts_async(
    db: AsyncSession, request: ApprovalRequest, org_id: UUID
) -> _RequestFacts:
    """Read them from whoever describes the target; missing facts are left out."""
    names = await people_names_async(db, org_id, [request.created_by])
    provider = get_target_summary_provider(request.target_type)
    summaries = (
        await provider(db, org_id, [request.target_id]) if provider is not None else {}
    )
    summary = summaries.get(request.target_id)
    return _RequestFacts(
        requester=names.get(str(request.created_by)),
        number=getattr(summary, 'number', None),
        amount=getattr(summary, 'total_value', None),
        currency=getattr(summary, 'currency', None),
    )


_DEAD_END_TITLE: dict[str, str] = {
    'en': 'Approval request stuck',
    'pl': 'Wniosek o akceptację utknął',
    'de': 'Genehmigungsanfrage hängt fest',
    'fr': "Demande d'approbation bloquée",
    'es': 'Solicitud de aprobación bloqueada',
    'pt': 'Solicitação de aprovação travada',
}
# Names the stage and the ways out: grant the access or withdraw the request.
# Sent to the people who can do either, never to an approver the door refuses.
# Two texts, because a stage naming the wrong people is fixed by granting one of
# them, an open stage by granting anybody.
_DEAD_END_NAMED_CONTENT: dict[str, str] = {
    'en': (
        'The request is waiting at stage \u201c{stage}\u201d, but nobody named on it '
        'can decide it. To unblock it, give one of them access to approvals, or '
        'withdraw the request.'
    ),
    'pl': (
        'Wniosek czeka na etapie \u201e{stage}\u201d, ale nikt z wymienionych osób nie może '
        'go zatwierdzić. Aby go odblokować, przyznaj którejś z tych osób dostęp do akceptacji '
        'albo wycofaj wniosek.'
    ),
    'de': (
        'Die Anfrage wartet auf der Stufe \u201e{stage}\u201c, aber niemand der genannten '
        'Personen kann sie entscheiden. Um sie freizugeben, geben Sie einer dieser Personen '
        'Zugriff auf Genehmigungen, oder ziehen Sie die Anfrage zurück.'
    ),
    'fr': (
        "La demande attend à l'étape \u00ab\u00a0{stage}\u00a0\u00bb, mais aucune des "
        "personnes nommées ne peut y décider. Pour la débloquer, accordez l'accès aux "
        "approbations à l'une de ces personnes, ou retirez la demande."
    ),
    'es': (
        'La solicitud espera en la etapa \u00ab{stage}\u00bb, pero ninguna de las personas '
        'indicadas puede decidirla. Para desbloquearla, concede acceso a aprobaciones a una '
        'de ellas, o retira la solicitud.'
    ),
    'pt': (
        'A solicitação aguarda na etapa \u201c{stage}\u201d, mas nenhuma das pessoas '
        'indicadas pode decidi-la. Para destravá-la, dê a uma delas acesso às '
        'aprovações ou retire a solicitação.'
    ),
}
_DEAD_END_OPEN_CONTENT: dict[str, str] = {
    'en': (
        'The request is waiting at stage \u201c{stage}\u201d, but nobody can '
        'decide it. To unblock it, give someone access to approvals, or '
        'withdraw the request.'
    ),
    'pl': (
        'Wniosek czeka na etapie \u201e{stage}\u201d, ale nikt nie może go '
        'zatwierdzić. Aby go odblokować, przyznaj komuś dostęp do akceptacji '
        'albo wycofaj wniosek.'
    ),
    'de': (
        'Die Anfrage wartet auf der Stufe \u201e{stage}\u201c, aber niemand kann '
        'sie entscheiden. Um sie freizugeben, geben Sie jemandem Zugriff auf '
        'Genehmigungen, oder ziehen Sie die Anfrage zurück.'
    ),
    'fr': (
        "La demande attend à l'étape \u00ab\u00a0{stage}\u00a0\u00bb, mais "
        "personne ne peut y décider. Pour la débloquer, accordez à quelqu'un "
        "l'accès aux approbations, ou retirez la demande."
    ),
    'es': (
        'La solicitud espera en la etapa \u00ab{stage}\u00bb, pero nadie puede '
        'decidirla. Para desbloquearla, concede a alguien acceso a '
        'aprobaciones, o retira la solicitud.'
    ),
    'pt': (
        'A solicitação aguarda na etapa \u201c{stage}\u201d, mas ninguém pode '
        'decidi-la. Para destravá-la, dê a alguém acesso às aprovações ou '
        'retire a solicitação.'
    ),
}


async def clear_settled_notices(
    db: AsyncSession, org_id: UUID, request_id: UUID
) -> None:
    """Mark a settled request's unread notices read, so the bell stops counting it.

    Call it before the outcome notices are written: those must stay unread.
    """
    await core_api.notifications.mark_read_by_meta_async(
        db, org_id, 'approval_request_id', str(request_id)
    )


async def _stage_verdict_async(
    db: AsyncSession,
    org_id: UUID,
    request: ApprovalRequest,
    stage_def: dict[str, Any],
) -> tuple[str | None, set[UUID]]:
    """Why nobody could decide this stage (``None``: somebody can), and who can.

    The rule of ``_services_solvability``, so a notice never promises a decision
    the door refuses. The requester counts only when the organization lets them
    decide their own request.
    """
    named = named_approvers(stage_def)
    deciders = await deciders_async(db, org_id, named)

    approver_holders: set[UUID] | None = None
    if not named:
        approver_holders = await core_api.roles.holders_of_permission_async(
            db, organization_id=org_id, permission=APPROVE_GRANT
        )

    requester_may_decide_own = False
    if request.created_by in named or (
        approver_holders is not None and request.created_by in approver_holders
    ):
        from ._services_decisions import _may_decide_on_own_request

        requester_may_decide_own = await _may_decide_on_own_request(
            db, org_id, request.created_by
        )

    reason = cannot_be_decided_reason(
        stage_def,
        org_has_approver=bool(approver_holders)
        if approver_holders is not None
        else True,
        deciders=deciders,
        requester_id=request.created_by,
        approver_holders=approver_holders,
        requester_may_decide_own=requester_may_decide_own,
    )
    if approver_holders is not None:
        deciders = set(approver_holders)
    if not requester_may_decide_own:
        deciders.discard(request.created_by)
    return reason, deciders


async def _notify_stage_dead_end_async(
    db: AsyncSession,
    request: ApprovalRequest,
    stage_name: str,
    reason: str,
    org_id: UUID,
) -> None:
    """Tell the requester and the administrators that nobody can decide the stage.

    The requester can withdraw the request, an administrator can grant the
    access. Each is told once.
    """
    title = _DEAD_END_TITLE
    copy = (
        _DEAD_END_NAMED_CONTENT
        if reason == NAMED_APPROVERS_CANNOT_DECIDE
        else _DEAD_END_OPEN_CONTENT
    )
    content = core_api.notifications.localize(copy, stage=stage_name)
    meta_data = {
        'approval_request_id': str(request.id),
        'target_type': request.target_type,
        'kind': 'approval_dead_end',
        'reason': reason,
    }

    # Failures are not caught here: whoever calls
    # ``_notify_pending_stage_approvers_async`` catches and logs them.
    # Administrators by authority, not by role name: a custom role that may
    # grant the access counts too.
    administrators = await core_api.roles.administrators_async(
        db, organization_id=org_id
    )
    recipients: list[UUID] = [request.created_by, *administrators]

    dtos = []
    for user_id in dict.fromkeys(recipients):
        dto = await core_api.notifications.create_async(
            db,
            user_id=user_id,
            title=title,
            content=content,
            notification_type='warning',
            link=QUEUE_LINK,
            meta_data=meta_data,
        )
        if dto is not None:
            dtos.append(dto)

    await core_api.notifications.publish_async(db, dtos)


async def _notify_pending_stage_approvers_async(
    db: AsyncSession,
    request: ApprovalRequest,
    stages: list[dict[str, Any]],
    org_id: UUID,
) -> None:
    """Notify the people who can decide the request's current stage.

    A no-op when the request is already settled (every stage may have been
    auto-skipped).
    """
    if request.status not in OPEN_STATUSES:
        return

    stage_def = next(
        (s for s in stages if s.get('order') == request.current_stage), None
    )
    if stage_def is None:
        return

    reason, deciders = await _stage_verdict_async(db, org_id, request, stage_def)
    if reason is not None:
        # Tell the people who can end the wait what it would take.
        await _notify_stage_dead_end_async(
            db, request, stage_label(stage_def), reason, org_id
        )
        return

    # Only people the door lets through: never promise a decision it refuses.
    users: Sequence[UserProfileDTO | UserDTO]
    try:
        users = await core_api.users.get_by_ids_async(db, org_id, list(deciders))
    except Exception as exc:  # noqa: BLE001 — resolution is best-effort
        logger.warning('[Approvals] notify: failed to resolve approvers: %s', exc)
        return

    if not users:
        return

    facts = await _request_facts_async(db, request, org_id)

    notification_dtos = []
    for user in users:
        lang = user.preferred_language or 'en'
        title = facts.title(lang)
        content = facts.content(lang)
        try:
            dto = await core_api.notifications.create_async(
                db,
                user_id=user.id,
                title=title,
                content=content,
                notification_type='info',
                link=QUEUE_LINK,
                meta_data={
                    'approval_request_id': str(request.id),
                    'target_type': request.target_type,
                },
            )
            if dto is not None:
                notification_dtos.append(dto)
        except Exception as exc:  # noqa: BLE001 — one recipient's failure must not stop the rest
            logger.warning(
                '[Approvals] notify: failed to notify user %s: %s', user.id, exc
            )

    # Real-time fan-out is best-effort (publish_async never raises; it logs).
    await core_api.notifications.publish_async(db, notification_dtos)

    # Email is secondary; global SMTP configured via env. Never blocks.
    for user in users:
        if not user.email:
            continue
        try:
            lang = user.preferred_language or 'en'
            subject = facts.title(lang)
            # Names and document numbers are user input, and only this channel
            # renders them as markup.
            body = escape(facts.content(lang))
            html = (
                '<html><body style="font-family:sans-serif;line-height:1.6;'
                'color:#333;"><p>'
                f'{body}</p><p><a href="{QUEUE_LINK}">'
                f'{_loc(_OPEN_QUEUE, lang)}</a></p></body></html>'
            )
            await core_api.email.send_async(
                user.email, subject, html, organization_id=org_id
            )
        except Exception as exc:  # noqa: BLE001 — email is best-effort
            logger.warning(
                '[Approvals] notify: email to %s failed: %s', user.email, exc
            )


DOC_OPEN_LINK = '/warehouse/documents/{doc_id}'

_REJECT_TITLE: dict[str, str] = {
    'en': 'Your approval request was rejected',
    'pl': 'Twój wniosek o akceptację został odrzucony',
    'de': 'Ihre Genehmigungsanfrage wurde abgelehnt',
    'fr': "Votre demande d'approbation a été rejetée",
    'es': 'Su solicitud de aprobación fue rechazada',
    'pt': 'Sua solicitação de aprovação foi rejeitada',
}
_REJECT_CONTENT: dict[str, str] = {
    'en': 'Reason: {reason}. Open the document to fix and re-submit.',
    'pl': 'Powód: {reason}. Otwórz dokument, aby poprawić i wysłać ponownie.',
    'de': 'Grund: {reason}. Öffnen Sie das Dokument, um es zu korrigieren und erneut einzureichen.',
    'fr': 'Motif : {reason}. Ouvrez le document pour le corriger et le renvoyer.',
    'es': 'Motivo: {reason}. Abra el documento para corregirlo y reenviarlo.',
    'pt': 'Motivo: {reason}. Abra o documento para corrigi-lo e reenviá-lo.',
}
_REJECT_NO_REASON: dict[str, str] = {
    'en': 'No reason provided. Open the document to fix and re-submit.',
    'pl': 'Brak powodu. Otwórz dokument, aby poprawić i wysłać ponownie.',
    'de': 'Kein Grund angegeben. Öffnen Sie das Dokument, um es zu korrigieren und erneut einzureichen.',
    'fr': 'Aucun motif fourni. Ouvrez le document pour le corriger et le renvoyer.',
    'es': 'No se proporcionó motivo. Abra el documento para corregirlo y reenviarlo.',
    'pt': 'Nenhum motivo informado. Abra o documento para corrigi-lo e reenviá-lo.',
}
_REJECT_OPEN_DOC: dict[str, str] = {
    'en': 'Open document',
    'pl': 'Otwórz dokument',
    'de': 'Dokument öffnen',
    'fr': 'Ouvrir le document',
    'es': 'Abrir documento',
    'pt': 'Abrir documento',
}


async def _tell_requester_async(
    db: AsyncSession,
    *,
    org_id: UUID,
    doc_id: UUID,
    request_id: UUID,
    requester_id: UUID,
    kind: str,
    notification_type: str,
    wording: Callable[[str], tuple[str, str]],
) -> None:
    """Tell the requester how their request ended: bell, push and e-mail.

    ``wording`` turns the requester's language into the title and the body.
    Best-effort: any failure is logged, never raised.
    """
    try:
        requester = await core_api.users.get_full_async(db, org_id, requester_id)
    except Exception as exc:  # noqa: BLE001 — the notice is best-effort
        logger.warning(
            '[Approvals] notify %s: failed to load requester %s: %s',
            kind,
            requester_id,
            exc,
        )
        return

    if requester is None:
        return

    lang = requester.preferred_language or 'en'
    title, body = wording(lang)
    link = DOC_OPEN_LINK.format(doc_id=doc_id)

    try:
        dto = await core_api.notifications.create_async(
            db,
            user_id=requester_id,
            title=title,
            content=body,
            notification_type=notification_type,
            link=link,
            meta_data={
                'approval_request_id': str(request_id),
                'document_id': str(doc_id),
                'kind': kind,
            },
        )
    except Exception as exc:  # noqa: BLE001 — the notice is best-effort
        logger.warning(
            '[Approvals] notify %s: create_async failed for %s: %s',
            kind,
            requester_id,
            exc,
        )
        return

    if dto is not None:
        try:
            await core_api.notifications.publish_async(db, [dto])
        except Exception as exc:  # noqa: BLE001 — the notice is best-effort
            logger.warning('[Approvals] notify %s: publish_async failed: %s', kind, exc)

    if requester.email:
        try:
            open_label = _loc(_REJECT_OPEN_DOC, lang)
            # The body can carry the approver's note, and only this channel
            # renders it as markup.
            html = (
                '<html><body style="font-family:sans-serif;line-height:1.6;'
                'color:#333;"><p>'
                f'{escape(body)}</p><p><a href="{link}">{open_label}</a></p>'
                '</body></html>'
            )
            await core_api.email.send_async(
                requester.email, title, html, organization_id=org_id
            )
        except Exception as exc:  # noqa: BLE001 — email is best-effort
            logger.warning(
                '[Approvals] notify %s: email to %s failed: %s',
                kind,
                requester.email,
                exc,
            )


async def notify_rejection_async(
    db: AsyncSession,
    *,
    org_id: UUID,
    doc_id: UUID,
    request_id: UUID,
    requester_id: UUID,
    reason: str | None,
) -> None:
    """Notify the requester that their approval request was rejected."""

    def wording(lang: str) -> tuple[str, str]:
        if reason:
            body = _loc(_REJECT_CONTENT, lang).format(reason=reason)
        else:
            body = _loc(_REJECT_NO_REASON, lang)
        return _loc(_REJECT_TITLE, lang), body

    await _tell_requester_async(
        db,
        org_id=org_id,
        doc_id=doc_id,
        request_id=request_id,
        requester_id=requester_id,
        kind='approval_rejected',
        notification_type='warning',
        wording=wording,
    )


_APPROVE_TITLE: dict[str, str] = {
    'en': 'Your approval request was approved',
    'pl': 'Twój wniosek o akceptację został zatwierdzony',
    'de': 'Ihre Genehmigungsanfrage wurde genehmigt',
    'fr': "Votre demande d'approbation a été approuvée",
    'es': 'Su solicitud de aprobación fue aprobada',
    'pt': 'Sua solicitação de aprovação foi aprovada',
}
_APPROVE_CONTENT: dict[str, str] = {
    'en': 'Note: {notes}. Open the document to see where it stands.',
    'pl': 'Uwaga: {notes}. Otwórz dokument, aby zobaczyć, co dalej.',
    'de': 'Hinweis: {notes}. Öffnen Sie das Dokument, um den Stand zu sehen.',
    'fr': 'Remarque : {notes}. Ouvrez le document pour voir où il en est.',
    'es': 'Nota: {notes}. Abra el documento para ver cómo sigue.',
    'pt': 'Observação: {notes}. Abra o documento para ver o andamento.',
}
_APPROVE_NO_NOTES: dict[str, str] = {
    'en': 'Open the document to see where it stands.',
    'pl': 'Otwórz dokument, aby zobaczyć, co dalej.',
    'de': 'Öffnen Sie das Dokument, um den Stand zu sehen.',
    'fr': 'Ouvrez le document pour voir où il en est.',
    'es': 'Abra el documento para ver cómo sigue.',
    'pt': 'Abra o documento para ver o andamento.',
}


async def notify_approval_async(
    db: AsyncSession,
    *,
    org_id: UUID,
    doc_id: UUID,
    request_id: UUID,
    requester_id: UUID,
    notes: str | None,
) -> None:
    """Notify the requester that their approval request was approved."""

    def wording(lang: str) -> tuple[str, str]:
        if notes:
            body = _loc(_APPROVE_CONTENT, lang).format(notes=notes)
        else:
            body = _loc(_APPROVE_NO_NOTES, lang)
        return _loc(_APPROVE_TITLE, lang), body

    await _tell_requester_async(
        db,
        org_id=org_id,
        doc_id=doc_id,
        request_id=request_id,
        requester_id=requester_id,
        kind='approval_approved',
        notification_type='success',
        wording=wording,
    )


# For a request whose workflow went off. The closure says why it ended; the
# consequence says whether the item may now be carried out.
_CLOSED_TITLE: dict[str, str] = {
    'en': 'Your approval request was closed',
    'pl': 'Twój wniosek o akceptację został zamknięty',
    'de': 'Ihre Genehmigungsanfrage wurde geschlossen',
    'fr': "Votre demande d'approbation a été clôturée",
    'es': 'Su solicitud de aprobación fue cerrada',
    'pt': 'Sua solicitação de aprovação foi encerrada',
}
_CLOSURE_CONTENT: dict[str, dict[str, str]] = {
    'workflow deactivated': {
        'en': 'The approval workflow was deactivated, so nothing is waiting for a decision any more.',
        'pl': 'Przepływ akceptacji został wyłączony, więc nic już nie czeka na decyzję.',
        'de': 'Der Genehmigungsablauf wurde deaktiviert, es wartet nichts mehr auf eine Entscheidung.',
        'fr': "Le circuit d'approbation a été désactivé : plus rien n'attend de décision.",
        'es': 'El flujo de aprobación se desactivó, así que nada espera una decisión.',
        'pt': 'O fluxo de aprovação foi desativado, então nada mais aguarda uma decisão.',
    },
    'workflow deleted': {
        'en': 'The approval workflow was deleted, so nothing is waiting for a decision any more.',
        'pl': 'Przepływ akceptacji został usunięty, więc nic już nie czeka na decyzję.',
        'de': 'Der Genehmigungsablauf wurde gelöscht, es wartet nichts mehr auf eine Entscheidung.',
        'fr': "Le circuit d'approbation a été supprimé : plus rien n'attend de décision.",
        'es': 'El flujo de aprobación se eliminó, así que nada espera una decisión.',
        'pt': 'O fluxo de aprovação foi excluído, então nada mais aguarda uma decisão.',
    },
}

# Nothing else holds the item: a released order, or a document no setting
# demands an approval of.
_GOES_ON_CONTENT: dict[str, str] = {
    'en': 'The item goes on without approval.',
    'pl': 'Pozycja przechodzi dalej bez akceptacji.',
    'de': 'Der Vorgang geht ohne Genehmigung weiter.',
    'fr': "L'élément poursuit sans approbation.",
    'es': 'El elemento sigue sin aprobación.',
    'pt': 'O item segue adiante sem aprovação.',
}

# The target's own module still demands an approval, so the closed request is not
# permission to go on. Names the settings the administrator's switch-off dialog
# names, from the same scope.
_STILL_REQUIRED_CONTENT: dict[str, str] = {
    'en': (
        'Your request is closed, but that is not an approval. Still requiring '
        'approval: {settings}. The item stops at completion until that setting '
        'is cleared or a workflow is active again.'
    ),
    'pl': (
        'Twój wniosek został zamknięty, ale to nie jest akceptacja. '
        'Akceptacji nadal wymaga: {settings}. Pozycja zatrzyma się przy '
        'zakończeniu, dopóki ustawienie nie zostanie wyczyszczone lub nie '
        'będzie znów aktywnego przepływu.'
    ),
    'de': (
        'Ihr Antrag wurde geschlossen, aber das ist keine Genehmigung. '
        'Weiterhin genehmigungspflichtig laut: {settings}. Der Vorgang bleibt '
        'beim Abschluss stehen, bis diese Einstellung gelöscht ist oder wieder '
        'ein Ablauf aktiv ist.'
    ),
    'fr': (
        "Votre demande a été clôturée, mais ce n'est pas une approbation. "
        "Une approbation reste exigée par : {settings}. L'élément s'arrête à "
        "la clôture tant que ce réglage n'est pas vidé ou qu'un circuit n'est "
        'pas de nouveau actif.'
    ),
    'es': (
        'Su solicitud fue cerrada, pero eso no es una aprobación. Siguen '
        'exigiendo aprobación: {settings}. El elemento se detiene al '
        'completarse hasta que se borre ese ajuste o vuelva a haber un flujo '
        'activo.'
    ),
    'pt': (
        'Sua solicitação foi encerrada, mas isso não é uma aprovação. Ainda '
        'exigem aprovação: {settings}. O item para na conclusão até que essa '
        'configuração seja limpa ou volte a haver um fluxo ativo.'
    ),
}

# The names the switch-off dialog shows. A setting missing here reaches the
# reader as its key, as it does there.
_SETTING_NAMES: dict[str, dict[str, str]] = {
    'en': {
        'approval_threshold': 'the approval threshold',
        'approval_required_for_types': 'the document types that need approval',
    },
    'pl': {
        'approval_threshold': 'próg akceptacji',
        'approval_required_for_types': 'lista typów dokumentów wymagających akceptacji',
    },
    'de': {
        'approval_threshold': 'der Genehmigungsschwellenwert',
        'approval_required_for_types': 'die genehmigungspflichtigen Dokumenttypen',
    },
    'fr': {
        'approval_threshold': "le seuil d'approbation",
        'approval_required_for_types': 'la liste des types de documents soumis à approbation',
    },
    'es': {
        'approval_threshold': 'el umbral de aprobación',
        'approval_required_for_types': 'la lista de tipos de documento que requieren aprobación',
    },
    'pt': {
        'approval_threshold': 'o limite de aprovação',
        'approval_required_for_types': 'a lista de tipos de documento que exigem aprovação',
    },
}


async def _still_required_by_settings(
    db: AsyncSession, org_id: UUID, target: tuple[str, UUID] | None
) -> list[str]:
    """The settings that still demand an approval of this released target.

    Empty when it may go on: releasing a requesting target confirms it, and
    nothing guards it afterwards (``target_types.REQUESTING_TARGET_TYPES``). A
    gated one goes back under its module's gate, and that module's scope provider
    answers. It answers for the kind of target, not this item: whether a document
    is over its threshold is decided at completion.
    """
    if target is None:
        return []
    target_type = target[0]
    if target_type in REQUESTING_TARGET_TYPES:
        return []
    scope = await describe_scope_async(db, org_id, target_type)
    return list(scope.required_by_settings) if scope is not None else []


def _named_settings(settings: Sequence[str], lang: str) -> str:
    names = _SETTING_NAMES.get(lang, _SETTING_NAMES['en'])
    return ', '.join(names.get(name, name) for name in settings)


async def _target_number(
    db: AsyncSession, org_id: UUID, target: tuple[str, UUID] | None
) -> str | None:
    """The human number of a request's target, or ``None`` when nobody can say."""
    if target is None:
        return None
    from .target_summaries import get_target_summary_provider

    provider = get_target_summary_provider(target[0])
    if provider is None:
        return None
    summary = (await provider(db, org_id, [target[1]])).get(target[1])
    return getattr(summary, 'number', None)


async def notify_request_closed(
    db: AsyncSession,
    org_id: UUID,
    request_id: UUID,
    requester_id: UUID,
    *,
    reason: str,
    target: tuple[str, UUID] | None = None,
) -> None:
    """Tell the requester their request was closed because its workflow went off.

    ``target`` (type, id) lets the notice name the item by its number, when its
    module can say one, and say whether it may go on
    (``_still_required_by_settings``). In-app only and best-effort: a failure is
    logged and never fails the switch-off.
    """
    try:
        requester = await core_api.users.get_full_async(db, org_id, requester_id)
        if requester is None:
            return
        lang = requester.preferred_language or 'en'
        texts = _CLOSURE_CONTENT.get(reason, _CLOSURE_CONTENT['workflow deactivated'])
        still_required = await _still_required_by_settings(db, org_id, target)
        if still_required:
            consequence = _loc(_STILL_REQUIRED_CONTENT, lang).format(
                settings=_named_settings(still_required, lang)
            )
        else:
            consequence = _loc(_GOES_ON_CONTENT, lang)
        content = f'{_loc(texts, lang)} {consequence}'
        number = await _target_number(db, org_id, target)
        if number:
            content = f'{number}: {content}'
        dto = await core_api.notifications.create_async(
            db,
            user_id=requester_id,
            title=_loc(_CLOSED_TITLE, lang),
            content=content,
            notification_type='info',
            link='/approvals',
            meta_data={
                'approval_request_id': str(request_id),
                'kind': 'approval_closed',
                'reason': reason,
            },
        )
        if dto is not None:
            await core_api.notifications.publish_async(db, [dto])
    except Exception as exc:  # noqa: BLE001 — the notice is best-effort
        logger.warning(
            '[Approvals] notify_request_closed failed for %s: %s', requester_id, exc
        )
