"""Warehouse's cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import select

from app.modules.warehouse.models import WmsPickLine
from tests.integration._foreign_ids import Case, Org, Own, R, record

_API = '/api/v1/warehouse'
_DOCS = f'{_API}/documents'
_BOARD = f'{_API}/work-items'


async def _place(org: Org, name: str, **extra: Any) -> Any:
    made = await org.post('/api/v1/locations', {'name': name, **extra})
    return made['id']


async def _receipt(org: Org, target: str | None = None) -> dict[str, Any]:
    return {
        'type': 'IN',
        'partner_id': await org.get('partner'),
        'target_location_id': target or await org.get('location2'),
        'lines': [
            {
                'product_template_id': await org.get('product'),
                'expected_quantity': 10,
                'uom_id': await org.get('gram'),
            }
        ],
    }


async def _issue(org: Org) -> dict[str, Any]:
    await org.get('lot')
    return {
        'type': 'OUT',
        'partner_id': await org.get('customer'),
        'source_location_id': await org.get('location'),
        'lines': [{'item_id': await org.get('item'), 'expected_quantity': 5}],
    }


async def _drafted(org: Org, body: dict[str, Any]) -> Any:
    return (await org.post(_DOCS, body))['id']


async def _confirmed(org: Org, body: dict[str, Any]) -> Any:
    document = await _drafted(org, body)
    await org.call('PATCH', f'{_DOCS}/{document}/confirm')
    return document


async def _first_line(org: Org, document: str) -> Any:
    made = await org.call('GET', f'{_DOCS}/{await org.get(document)}')
    return made['lines'][0]['id']


def _with_line(kind: str, make: Callable[[Org], Awaitable[Any]]) -> None:
    """Record the document *make* builds as *kind*, and its line as *kind*_line."""

    async def document(org: Org) -> Any:
        return await make(org)

    async def line(org: Org) -> Any:
        return await _first_line(org, kind)

    record(kind)(document)
    record(f'{kind}_line')(line)


async def _draft_receipt(org: Org) -> Any:
    return await _drafted(org, await _receipt(org))


async def _confirmed_receipt(org: Org) -> Any:
    return await _confirmed(org, await _receipt(org))


async def _confirmed_issue(org: Org) -> Any:
    return await _confirmed(org, await _issue(org))


_with_line('draft_receipt', _draft_receipt)
_with_line('confirmed_receipt', _confirmed_receipt)
_with_line('confirmed_issue', _confirmed_issue)
# A session holds its document, so each session has one of its own.
_with_line('scanned_receipt', _confirmed_receipt)
_with_line('picked_issue', _confirmed_issue)


@record('draft_transfer')
async def _draft_transfer(org: Org) -> Any:
    return await _drafted(
        org,
        {
            'type': 'INT',
            'source_location_id': await org.get('location'),
            'target_location_id': await org.get('location2'),
            'lines': [{'item_id': await org.get('item'), 'expected_quantity': 1}],
        },
    )


@record('completed_receipt')
async def _completed_receipt(org: Org) -> Any:
    return (await org.post(f'{_DOCS}/post', await _receipt(org)))['id']


async def _session(org: Org, kind: str, document: str) -> Any:
    made = await org.post(f'{_DOCS}/{await org.get(document)}/{kind}/start')
    return made['id']


@record('receiving_session')
async def _receiving_session(org: Org) -> Any:
    return await _session(org, 'receiving', 'scanned_receipt')


@record('picking_session')
async def _picking_session(org: Org) -> Any:
    return await _session(org, 'picking', 'picked_issue')


async def _session_line(org: Org, model: Any, session: str) -> Any:
    async with org.db() as db:
        query = select(model.id).where(model.session_id == await org.get(session))
        return str((await db.scalars(query)).first())


@record('receiving_line')
async def _receiving_line(org: Org) -> Any:
    return await _session_line(org, WmsPickLine, 'receiving_session')


@record('picking_line')
async def _picking_line(org: Org) -> Any:
    return await _session_line(org, WmsPickLine, 'picking_session')


async def _picked_issue(org: Org) -> Any:
    """A confirmed dispatch whose goods have been picked and wait to be packed."""
    document = await _confirmed_issue(org)
    session = (await org.post(f'{_DOCS}/{document}/picking/start'))['id']
    async with org.db() as db:
        query = select(WmsPickLine.id).where(WmsPickLine.session_id == session)
        line = str((await db.scalars(query)).one())
    await org.post(
        f'{_DOCS}/{document}/picking/{session}/short-pick',
        {'line_id': line, 'picked_quantity': 5},
    )
    return document


_with_line('unpacked_issue', _picked_issue)
_with_line('packed_issue', _picked_issue)


@record('package')
async def _package(org: Org) -> Any:
    made = await org.post(f'{_DOCS}/{await org.get("packed_issue")}/packages', {})
    return made['packages'][0]['id']


@record('short_issue')
async def _short_issue(org: Org) -> Any:
    """A confirmed dispatch whose shelf has since become the quarantine."""
    place = await _place(org, 'Held Shelf')
    item = await org.post(
        '/api/v1/items',
        {
            'name': 'Held goods',
            'template_id': await org.get('product2'),
            'location_id': place,
            'quantity': 10,
            'uom_id': await org.get('gram'),
        },
    )
    document = await _confirmed(
        org,
        {
            'type': 'OUT',
            'partner_id': await org.get('customer'),
            'source_location_id': place,
            'lines': [{'item_id': item['id'], 'expected_quantity': 10}],
        },
    )
    await org.call('PUT', f'{_API}/profile', json={'quarantine_location_id': place})
    return document


@record('partner_place')
async def _partner_place(org: Org) -> Any:
    """A customer's shelf holding goods that are still the organization's."""
    place = await _place(org, 'Cafe Shelf', partner_id=await org.get('customer'))
    await org.post(
        '/api/v1/items',
        {
            'name': 'On consignment',
            'template_id': await org.get('product'),
            'location_id': place,
            'quantity': 100,
            'uom_id': await org.get('gram'),
        },
    )
    return place


@record('waiting_line')
async def _waiting_line(org: Org) -> Any:
    """A received line still standing in its warehouse's receiving area."""
    warehouse = await _place(org, 'Two Step Depot')
    await org.call(
        'PUT',
        f'{_API}/putaway/receiving-modes/{warehouse}',
        json={'two_step': True},
    )
    made = await org.post(f'{_DOCS}/post', await _receipt(org, warehouse))
    return made['lines'][0]['id']


@record('custom_task')
async def _custom_task(org: Org) -> Any:
    return (await org.post(f'{_BOARD}/custom', {'title': 'Sweep'}))['source_id']


@record('print_template')
async def _print_template(org: Org) -> Any:
    made = await org.post(
        f'{_API}/templates',
        {
            'name': 'Slip',
            'module': 'warehouse',
            'document_type': 'OUT',
            'body_html': '<p>Slip</p>',
        },
    )
    return made['id']


@record('tax_rate')
async def _tax_rate(org: Org) -> Any:
    return (await org.post(f'{_API}/tax-rates', {'name': 'Reduced', 'rate': 8}))['id']


@record('putaway_rule')
async def _putaway_rule(org: Org) -> Any:
    made = await org.post(
        f'{_API}/putaway-rules',
        {
            'product_template_id': await org.get('product2'),
            'target_location_id': await org.get('location2'),
        },
    )
    return made['id']


_RECEIPT = {
    'type': 'IN',
    'partner_id': R('partner'),
    'target_location_id': R('location2'),
    'lines': [
        {
            'product_template_id': R('product'),
            'expected_quantity': 0.01,
            'uom_id': R('mass_unit'),
            'source_po_line_id': R('confirmed_order_line'),
            'target_location_id': R('location2'),
        }
    ],
}
_TRANSFER = {
    'type': 'INT',
    'source_location_id': R('location'),
    'target_location_id': R('location2'),
    'lines': [{'item_id': R('item'), 'expected_quantity': 1}],
}


def _without_type(body: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in body.items() if key != 'type'}


@record('internal_type')
async def _internal_type(org: Org) -> Any:
    return 'INT'


@record('custom_kind')
async def _custom_kind(org: Org) -> Any:
    return 'custom'


_MAPPING = {'name': 'name', 'quantity': 'qty'}
_PASTED = {'text': 'name\tqty\nFlour\t1', 'mapping_json': _MAPPING}
_SHEET = {'file': ('lines.csv', b'name,qty\nFlour,1\n', 'text/csv')}
_FORM = {'mapping_json': json.dumps(_MAPPING)}

_RULE = {'product_template_id': R('product'), 'location_ids': [R('location')]}
_ONE_TARGET = {
    'product_template_id': R('product'),
    'target_location_id': R('location2'),
}

_SHORT = {'discrepancy_code': 'SHORTAGE'}
_ONLY_READ = (
    'the lines are only read from the sheet and nothing is stored; a place that '
    "is not the organization's holds none of its stock"
)
_PREVIEW = "a preview stores nothing; a record not the organization's is read as none"

CASES = [
    Case(f'POST {_DOCS}', _RECEIPT),
    Case(f'POST {_DOCS}', _TRANSFER),
    Case(f'POST {_DOCS}/post', _RECEIPT),
    Case(f'POST {_DOCS}/post', _TRANSFER),
    Case(
        f'PUT {_DOCS}/{{doc_id}}',
        _without_type(_RECEIPT),
        at={'doc_id': 'draft_receipt'},
    ),
    Case(
        f'PUT {_DOCS}/{{doc_id}}',
        _without_type(_TRANSFER),
        at={'doc_id': 'draft_transfer'},
    ),
    Case(
        f'PATCH {_DOCS}/{{doc_id}}/complete',
        {'lines': [{'line_id': R('confirmed_receipt_line'), 'done_quantity': 10}]},
        at={'doc_id': 'confirmed_receipt'},
    ),
    Case(
        f'POST {_DOCS}/{{doc_id}}/post',
        {'lines': [{'line_id': R('draft_receipt_line'), 'done_quantity': 10}]},
        at={'doc_id': 'draft_receipt'},
    ),
    Case(
        f'PATCH {_DOCS}/{{doc_id}}/lines/{{line_id}}',
        {'target_location_id': R('location')},
        at={'doc_id': 'draft_receipt', 'line_id': 'draft_receipt_line'},
    ),
    Case(
        f'POST {_API}/corrections',
        {
            'corrects_document_id': R('completed_receipt'),
            'lines': [{'original_line_number': 1, 'quantity_delta': -1}],
            'reason_code': 'WRONG_QUANTITY',
        },
    ),
    Case(
        f'POST {_DOCS}/{{doc_id}}/packages',
        {'line': {'document_line_id': R('unpacked_issue_line'), 'quantity': 1}},
        at={'doc_id': 'unpacked_issue'},
    ),
    Case(
        f'POST {_DOCS}/{{doc_id}}/packages/{{package_id}}/label/print',
        {'agent_id': R('print_agent')},
        at={'doc_id': 'packed_issue', 'package_id': 'package'},
    ),
    Case(
        f'POST {_DOCS}/{{document_id}}/picking/{{session_id}}/short-pick',
        {'line_id': R('picking_line'), 'picked_quantity': 1, **_SHORT},
        at={'document_id': 'picked_issue', 'session_id': 'picking_session'},
    ),
    Case(
        f'POST {_DOCS}/{{document_id}}/receiving/{{session_id}}/short-receive',
        {'line_id': R('receiving_line'), 'received_quantity': 1},
        at={'document_id': 'scanned_receipt', 'session_id': 'receiving_session'},
    ),
    Case(
        f'POST {_API}/picking/coverage',
        {'document_ids': [R('short_issue')]},
        quiet='only reports which of the dispatches are short; another is none of them',
    ),
    Case(f'POST {_API}/picking/start', {'document_ids': [R('confirmed_issue')]}),
    Case(
        f'POST {_API}/import/lines',
        {**_FORM, 'type': 'INT', 'source_location_id': R('location')},
        form=True,
        files=_SHEET,
        quiet=_ONLY_READ,
    ),
    Case(
        f'POST {_API}/import/lines/paste',
        {**_PASTED, 'type': 'INT', 'source_location_id': R('location')},
        quiet=_ONLY_READ,
    ),
    Case(
        f'POST {_API}/import/opening-stock',
        {**_FORM, 'target_location_id': R('location')},
        form=True,
        files=_SHEET,
    ),
    Case(
        f'POST {_API}/partner-settlements',
        {
            'partner_id': R('customer'),
            'location_id': R('partner_place'),
            'lines': [
                {
                    'product_template_id': R('product'),
                    'sold_quantity': 1,
                    'unit_price': 2,
                }
            ],
        },
    ),
    Case(f'PUT {_API}/profile', {'default_template_id': R('print_template')}),
    Case(f'PUT {_API}/profile', {'quarantine_location_id': R('empty_location')}),
    Case(f'POST {_API}/putaway-rules', _RULE),
    Case(f'POST {_API}/putaway-rules', {'category_id': R('category'), **_RULE}),
    Case(f'POST {_API}/putaway-rules', _ONE_TARGET),
    *(
        Case(
            f'PUT {_API}/putaway-rules/{{rule_id}}',
            body,
            at={'rule_id': 'putaway_rule'},
        )
        for body in (_RULE, _ONE_TARGET)
    ),
    Case(
        f'PUT {_API}/putaway-rules/{{rule_id}}',
        {'category_id': R('category'), 'product_template_id': None},
        at={'rule_id': 'putaway_rule'},
    ),
    Case(
        f'POST {_API}/putaway/capacity',
        {
            'location_id': R('empty_location'),
            'product_template_id': R('product'),
            'max_quantity': 100,
        },
    ),
    Case(
        f'PUT {_API}/putaway/home-shelf',
        {'product_template_id': R('product'), 'location_id': R('location')},
    ),
    Case(
        f'POST {_API}/putaway/preview',
        {
            'target_location_id': R('location2'),
            'lines': [
                {
                    'product_template_id': R('product'),
                    'quantity': 1,
                    'uom_id': R('mass_unit'),
                    'target_location_id': R('location'),
                }
            ],
        },
        quiet=_PREVIEW,
    ),
    Case(
        f'POST {_API}/putaway/preview',
        {
            'target_location_id': Own('location2'),
            'lines': [{'item_id': R('item'), 'quantity': 1}],
        },
        quiet=_PREVIEW,
    ),
    Case(
        f'POST {_API}/requests',
        {'lines': [{'product_template_id': R('product'), 'quantity': 1}]},
    ),
    Case(
        f'PUT {_API}/settings/type-configs/{{document_type}}',
        {
            'document_type': 'INT',
            'default_source_location_id': R('location'),
            'default_target_location_id': R('location2'),
        },
        at={'document_type': 'internal_type'},
    ),
    Case(
        f'PUT {_API}/tax-rates/categories/{{category_id}}',
        {'tax_rate_id': R('tax_rate')},
        at={'category_id': 'category'},
    ),
    Case(
        f'PUT {_API}/tax-rates/products/{{template_id}}',
        {'tax_rate_id': R('tax_rate')},
        at={'template_id': 'product'},
    ),
    Case(f'POST {_BOARD}/custom', {'title': 'Count', 'assignee_id': R('member')}),
    Case(
        f'POST {_BOARD}/putaway/{{line_id}}',
        {'location_id': R('location')},
        at={'line_id': 'waiting_line'},
    ),
    Case(
        f'PUT {_BOARD}/{{source_kind}}/{{source_id}}/assignee',
        {'assignee_id': R('member')},
        at={'source_kind': 'custom_kind', 'source_id': 'custom_task'},
    ),
]


NO_CASE = {
    (f'POST {_DOCS}/{{document_id}}/picking/{{session_id}}/scan', 'item_id'): (
        'a pick is matched by its barcode; this field is never read'
    ),
}
