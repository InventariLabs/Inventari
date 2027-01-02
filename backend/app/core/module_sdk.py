"""The backend module SDK: the one door through which a module reaches Core.

Shipped and installed modules import from the same place. Anything under
``app.`` not exported here is Core's own and may be renamed, split or deleted
between releases.

Two gates defend the door:

- the install-time safety scan (``module_safety_analysis``) lets a module from
  outside this repository import only ``app.core.contracts``,
  ``app.core.public_api``, this module, its own package and the declared API of
  a shipped module it requires;
- ``module_sdk_snapshot.json`` freezes the exported names and the signatures of
  the hooks a module implements. Adding a name is fine; removing or renaming an
  export, moving a parameter or making it required, or adding an abstract
  method to a hook base fails the architecture lint. After an intentional
  additive change, regenerate it::

    python manage.py arch lint --update-module-sdk-snapshot

Shipped modules that import Core directly are frozen in
``module_import_surface_baseline.txt``, which only shrinks; new code imports
from here.

Six registrations are deliberately not exported, because a name added here is a
promise kept for every later release: export enrichers
(``app.core.export_enrichers``), record placement
(``app.core.module_ownership``), template ranking (``app.core.template_ranking``),
supplier prices (``app.core.cost_estimates``), the period guard
(``app.core.period_guard``) and the label renderers (``app.core.label_rendering``).
Shipped modules import them from Core; CONTRACTS_STABILITY.md lists them as
in-tree only.
"""

from __future__ import annotations

from app.core._base_module import BaseModule
from app.core._event_types import SystemEvent
from app.core._interceptor_base import (
    CategoryInterceptor,
    InterceptorError,
    ItemInterceptor,
    StorageInterceptor,
)
from app.core._module_declarations import ModuleMetadata
from app.core._require_module import require_module
from app.core.api_key_auth import register_api_key_scope
from app.core.audit_actor import (
    assistant_is_acting,
    audit_actor_scope,
    current_actor,
)
from app.core.away_stock import AwayGoods, away_goods_async, register_away_goods
from app.core.context import ModuleContext
from app.core.contracts import ModuleModelBase
from app.core.contributions import (
    BaseContribution,
    ContributionRegistry,
    OwnedFileMeta,
    QuotaProvider,
    UploadPathResolver,
    contribution_registry,
)
from app.core.csv_export import rows_to_csv
from app.core.datetimes import format_date_for, format_datetime_for, utc_now
from app.core.db_utils import (
    acquire_advisory_lock,
    after_commit,
    hit_constraint,
    paginate_async,
)
from app.core.define_module import ModuleScheduledTask, define_module
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    read_only_post,
    require_any_permission,
    require_org,
    require_permission,
    require_read_write,
)
from app.core.edit_version import etag_of, if_match_holds, stale_edit_refusal
from app.core.exceptions import (
    AppException,
    ConflictException,
    ConflictRejectionError,
    EntityNotFoundError,
    ForbiddenException,
    LimitReachedError,
    NotFoundException,
    PeriodClosedError,
    QuotaExceededError,
    RoleInUseError,
    ServiceRejectionError,
    StockUnavailableError,
    ValidationException,
    catalogue_status_refusal,
    map_service_errors,
)
from app.core.file_reference import (
    cover_extension,
    cover_leaf,
    cover_leaf_of,
    served_url,
    stored_reference,
)
from app.core.grocy_file import GrocyFile, GrocyShoppingListEntry
from app.core.gs1 import Gs1Code, parse_gs1
from app.core.held_back_locations import (
    QUARANTINE_REASON,
    register_held_back_locations,
)
from app.core.import_run import import_run
from app.core.import_sheet import SheetColumns, cell_text, read_sheet
from app.core.interceptors import InterceptorPipeline, interceptor_pipeline
from app.core.limiter import limiter
from app.core.location_path import join_location_path
from app.core.logging import get_logger
from app.core.lot_trace import LotTraceSource, register_lot_trace_source
from app.core.migration_helpers import (
    convert_naive_timestamps_to_utc,
    create_index_if_absent,
    create_table_if_absent,
    relation_exists,
)
from app.core.module_identity import acting_for
from app.core.module_ownership import general_rows, hidden_module_tags_async
from app.core.module_scope import get_context_tags_of
from app.core.move_contributors import (
    MoveContributor,
    MoveMatches,
    register_move_contributor,
)
from app.core.open_package import (
    effective_expiry,
    is_marked_open,
    is_open_remainder,
)
from app.core.product_merge import ProductMerge, register_product_merge
from app.core.public_links import (
    PUBLIC_LINK_HEADER,
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    PublicPageOwner,
    find_public_link,
    is_private_address,
    new_public_token,
    product_profile_theme,
    public_link_address,
    public_page_owner,
    public_token_hash,
    unknown_public_link,
)
from app.core.public_requests import PublicRequests, PublicRequestState
from app.core.refused_rows import RefusedRowsFile, refused_rows_file
from app.core.scan_registry import ScanProvider, scan_registry
from app.core.settings_diff import journal_config_change, record_settings
from app.core.shelf_life import keeps_until
from app.core.uom_resolver import UomResolverAsync
from app.core.upload_validation import (
    ATTACHMENT_CONTENT_TYPES,
    FileSignatureMismatchError,
    FileTooLargeError,
    FileTypeNotAllowedError,
    UploadMessages,
    UploadPolicy,
)
from app.core.utils import pick_by_lang
from app.core.work_in_progress import register_work_in_progress_provider
from app.database import Base as CoreModelBase
from app.i18n import Language
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_module_error_message,
    get_unit_label,
    stated_quantity,
)
from app.schemas.pagination import (
    CursorPaginatedResponse,
    KeysetPaginatedResponse,
    PaginatedResponse,
)
from app.schemas.validators import (
    PRICE_MAX,
    PRICE_MAX_DIGITS,
    PRICE_SCALE,
    QUANTITY_MAX,
    ScannedCode,
    UnitPrice,
)
from app.services.identity_service import get_current_user

# Deliberately absent: the sync ``get_db`` (the async session and
# ``UserContextDTO`` are the supported pair), the ORM models, ``app.config`` and
# the helpers that carry Core's own policy (money, barcodes, file storage). A
# module asks ``core_api`` for data and reads settings through the module
# settings API. ``get_current_user`` is for a module that authenticates its own
# ASGI transport rather than a FastAPI route.
#
# A module from outside this repository models on ``ModuleModelBase``: its
# metadata holds only the module's tables, so Core's autogenerate never proposes
# them. ``CoreModelBase`` is Core's own base, exported for the shipped modules,
# whose relationships reach Core's mapped classes and whose test schema is built
# from Core's metadata.

__all__ = [
    'acquire_advisory_lock',
    'acting_for',
    'after_commit',
    'ATTACHMENT_CONTENT_TYPES',
    'PUBLIC_LINK_HEADER',
    'PRICE_MAX',
    'PRICE_MAX_DIGITS',
    'PRICE_SCALE',
    'QUANTITY_MAX',
    'QUARANTINE_REASON',
    'AppException',
    'AwayGoods',
    'BaseContribution',
    'BaseModule',
    'CategoryInterceptor',
    'ConflictException',
    'ConflictRejectionError',
    'ContributionRegistry',
    'CoreModelBase',
    'CursorPaginatedResponse',
    'EntityNotFoundError',
    'FileSignatureMismatchError',
    'FileTooLargeError',
    'FileTypeNotAllowedError',
    'ForbiddenException',
    'GrocyFile',
    'GrocyShoppingListEntry',
    'Gs1Code',
    'parse_gs1',
    'InterceptorError',
    'InterceptorPipeline',
    'ItemInterceptor',
    'KeysetPaginatedResponse',
    'LimitReachedError',
    'Language',
    'LotTraceSource',
    'ModuleContext',
    'ModuleMetadata',
    'ModuleModelBase',
    'ModuleScheduledTask',
    'MoveContributor',
    'MoveMatches',
    'NotFoundException',
    'OwnedFileMeta',
    'PaginatedResponse',
    'PeriodClosedError',
    'ProductMerge',
    'PublicLinks',
    'PublicLinkState',
    'PublicLinkVisit',
    'PublicRequestState',
    'PublicRequests',
    'PublicPageOwner',
    'QuotaExceededError',
    'QuotaProvider',
    'RefusedRowsFile',
    'RoleInUseError',
    'ScanProvider',
    'ScannedCode',
    'ServiceRejectionError',
    'SheetColumns',
    'StockUnavailableError',
    'StorageInterceptor',
    'SystemEvent',
    'UnitPrice',
    'UploadMessages',
    'UploadPathResolver',
    'UploadPolicy',
    'UomResolverAsync',
    'ValidationException',
    'assistant_is_acting',
    'audit_actor_scope',
    'away_goods_async',
    'catalogue_status_refusal',
    'cell_text',
    'current_actor',
    'contribution_registry',
    'convert_naive_timestamps_to_utc',
    'cover_extension',
    'cover_leaf',
    'cover_leaf_of',
    'create_index_if_absent',
    'create_table_if_absent',
    'define_module',
    'effective_expiry',
    'etag_of',
    'find_public_link',
    'format_date_for',
    'format_datetime_for',
    'general_rows',
    'get_async_db',
    'get_context_tags_of',
    'get_current_lang',
    'get_current_user',
    'get_current_user_context',
    'get_error_message',
    'get_logger',
    'get_module_error_message',
    'get_unit_label',
    'hidden_module_tags_async',
    'hit_constraint',
    'if_match_holds',
    'import_run',
    'interceptor_pipeline',
    'is_marked_open',
    'is_private_address',
    'is_open_remainder',
    'join_location_path',
    'journal_config_change',
    'keeps_until',
    'limiter',
    'map_service_errors',
    'new_public_token',
    'paginate_async',
    'pick_by_lang',
    'product_profile_theme',
    'public_link_address',
    'public_page_owner',
    'public_token_hash',
    'record_settings',
    'register_api_key_scope',
    'register_away_goods',
    'register_held_back_locations',
    'register_lot_trace_source',
    'register_product_merge',
    'read_only_post',
    'read_sheet',
    'refused_rows_file',
    'register_move_contributor',
    'register_work_in_progress_provider',
    'relation_exists',
    'require_any_permission',
    'require_module',
    'require_org',
    'require_permission',
    'require_read_write',
    'rows_to_csv',
    'scan_registry',
    'served_url',
    'stale_edit_refusal',
    'stated_quantity',
    'stored_reference',
    'unknown_public_link',
    'utc_now',
]
