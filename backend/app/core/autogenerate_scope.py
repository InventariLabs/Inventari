"""What ``alembic revision --autogenerate`` compares the database against.

``migrations/env.py`` and the schema gates share it, so ``make db-migrate``
and its test ask the same question. It keeps autogenerate from proposing to
drop module version tables and hand-built indexes.
"""

from __future__ import annotations

import importlib
from typing import Any

from sqlalchemy import MetaData
from sqlalchemy.engine import Connection
from sqlalchemy.schema import SchemaItem

#: Indexes a migration builds by hand (trigram, partial) that the models do not
#: carry; add a new one here. Never a unique index: it is a rule the models
#: must declare, so test databases built from them enforce it.
MIGRATION_OWNED_INDEXES = frozenset(
    {
        'ix_document_lines_brand_trgm',
        'ix_document_lines_held',
        'ix_document_lines_name_trgm',
        'ix_documents_external_reference_trgm',
        'ix_documents_notes_trgm',
        'ix_documents_number_trgm',
        'ix_documents_partner_name_trgm',
        'ix_event_outbox_unpublished',
        'ix_items_barcode_trgm',
        'ix_items_brand_trgm',
        'ix_items_label_code_trgm',
        'ix_items_name_trgm',
        'ix_items_org_name',
        'ix_items_serial_number_trgm',
        'ix_partners_name_trgm',
        'ix_product_templates_barcode_trgm',
        'ix_product_templates_name_trgm',
        'ix_product_templates_org_name',
        'ix_product_templates_sku_trgm',
        'ix_stock_moves_created_by',
        'ix_stock_moves_lot_id',
        'ix_stock_reservations_document_id',
    }
)

#: Per-module version tables, which the models never declare.
_MODULE_VERSION_TABLE_PREFIX = 'alembic_version_'


def load_model_metadata() -> MetaData:
    """``Base.metadata`` with every core and module model imported."""
    from app.core.module_registry import module_registry
    from app.database import Base

    importlib.import_module('app.core.template_models')
    importlib.import_module('app.models')
    module_registry.discover_modules()
    for module in module_registry.get_all():
        try:
            importlib.import_module(f'app.modules.{module.metadata.name}.models')
        except ImportError:
            pass  # a module without models.py
    return Base.metadata


def include_object(
    obj: SchemaItem,
    name: str | None,
    type_: str,
    reflected: bool,
    compare_to: SchemaItem | None,
) -> bool:
    """Alembic's ``include_object`` hook: leave out what migrations own."""
    if name is None:
        return True
    if type_ == 'table' and name.startswith(_MODULE_VERSION_TABLE_PREFIX):
        return False
    if (
        type_ == 'index'
        and reflected
        and compare_to is None
        and name in MIGRATION_OWNED_INDEXES
    ):
        return False
    return True


def schema_gaps(connection: Connection, metadata: MetaData) -> list[Any]:
    """How the live schema differs from the models, ignoring what migrations own.

    Shared by the schema gate and ``db stamp-baseline``. Ignored: tables of
    modules not installed here, foreign keys anchored on them, and hand-built
    indexes.
    """
    from alembic.autogenerate import compare_metadata
    from alembic.runtime.migration import MigrationContext
    from sqlalchemy import inspect

    diff = compare_metadata(
        MigrationContext.configure(
            connection, opts={'include_object': include_object, 'compare_type': True}
        ),
        metadata,
    )
    migrated_tables = set(inspect(connection).get_table_names())
    out_of_scope = {name for name in metadata.tables if name not in migrated_tables}

    def is_noise(operation: Any) -> bool:
        if any(name in str(operation) for name in out_of_scope):
            return True
        return (
            isinstance(operation, tuple)
            and operation[0] == 'remove_index'
            and operation[1].name in MIGRATION_OWNED_INDEXES
        )

    return [operation for operation in diff if not is_noise(operation)]
