import type { Item, Partner, ScannedTemplate, StorageType } from "@/types";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import type { MakerRecipe, ProductionOrder } from "@/modules/maker/types/maker";

/**
 * The approval request a target module (warehouse documents, purchase orders)
 * hands to the approvals slots. It uses this alias so that it need not import
 * the approvals module's API file.
 */
export type TargetApprovalRequest = ApprovalRequest;

/**
 * One line of a document still being filled in, as a contributor sees it.
 * Deliberately small: the screen's working shape belongs to the warehouse
 * module.
 */
export interface DraftLineView {
  /** Stable for the life of the draft; a module keys its own values by it. */
  key: string;
  itemId: string | null;
  productTemplateId: string | null;
  name: string;
  quantity: string;
  batchNumber: string | null;
  /** What modules keep on the line, each under its own name. */
  metaData: DocumentMetaData;
}

/**
 * Other modules' own fields on a document or a line: one key per module, named
 * after it, holding its values. The shape of the `meta_data` the documents API
 * stores and the pre-post check reads.
 */
export type DocumentMetaData = Record<string, Record<string, unknown>>;

/**
 * Put your module's values on the form, under your module's name; they are
 * sent when the screen saves or posts the document. Replaces what the module
 * had there; `null` or an empty object removes the key. Other modules' keys
 * are left alone.
 */
export type SetMetaData = (
  module: string,
  values: Record<string, unknown> | null,
) => void;

/**
 * Save your module's values on an existing document at once, under your
 * module's name. Refused once the document is completed or cancelled; the
 * promise rejects with the server's answer.
 */
export type SaveMetaData = (
  module: string,
  values: Record<string, unknown> | null,
) => Promise<void>;

/** Which screen a document form slot is on. */
export type DocumentFormAction = "receive" | "issue" | "document";

/**
 * Run something just before the screen saves or posts the document: the moment
 * to write the values a module collected to its own API.
 *
 * The callback may be async. If it throws, nothing is sent and the screen
 * shows the message: throw a `ReadableError` (from `@/module-sdk`) with a
 * sentence for the reader; a failed request to the module's own API shows its
 * 4xx message. Returns the function that withdraws the callback; call it when
 * the field leaves the screen.
 */
export type RegisterBeforeSubmit = (
  callback: () => void | Promise<void>,
) => () => void;

/** Maps slot names to the data they receive; TypedSlot<K> checks against it. */
export interface SlotDataMap {
  item_edit_extra: {
    item: Item;
    formData: Record<string, unknown>;
    handleInputChange: (field: string, value: unknown) => void;
    storageType?: StorageType;
    /**
     * Ask the host form to let the reader leave, warning first about unsaved
     * edits. A slot cannot see what the form holds, so anything that navigates
     * away goes through here.
     */
    requestLeave?: (go: () => void) => void;
    /**
     * Run something just before the form sends the product's own save. A throw
     * stops the save and the form shows the message (`RegisterBeforeSubmit`).
     */
    registerBeforeSubmit?: RegisterBeforeSubmit;
    /**
     * Report `true` while the slot holds typed values nobody has saved, so
     * closing the sheet asks first, and `false` once they are saved or
     * discarded.
     */
    reportDirty?: (dirty: boolean) => void;
  };
  quick_action_extra: { item: Item };
  /**
   * The slot inside the stock-action sheet, fed straight from the scan
   * response; a hand-written copy of `ScannedTemplate` would drift from it.
   */
  stock_action_extra: {
    barcode: string;
    template: ScannedTemplate | undefined;
  };
  global_notifications: Record<string, never>;
  items_page_header_extra: Record<string, never>;
  dashboard_widgets: { organizationId: string };
  quick_add_product_info: {
    formData: Record<string, unknown>;
    storageTypeCode?: string;
    /** The context tag of the category picked on the form, when it has one. */
    categoryContextTag?: string | null;
  };
  /**
   * The inventory dashboard's attention card, beside its "view all" link:
   * ``onOpen`` opens the replenish modal (``dashboard_replenish_modal``). The
   * contributor draws nothing when there is nothing to replenish. Not drawn on a
   * home's start page on a phone (see ``dashboard_activity_aside``).
   */
  dashboard_replenish_action: {
    onOpen: () => void;
  };
  dashboard_replenish_modal: {
    isOpen: boolean;
    onClose: () => void;
  };
  /**
   * The inventory dashboard, beside the recent moves: what a module keeps
   * going alongside the stock (the active shopping list).
   *
   * On a home's start page on a phone a contribution with a `tab` is a tile, and
   * is drawn with `layout: "tile"` while that tile is open: it stands alone
   * there, so it draws its own heading over the card and its loading, failed and
   * empty states. The page draws no `dashboard_replenish_action` in that layout;
   * the tile carries what its module offers there.
   */
  dashboard_activity_aside: { layout?: "tile" };
  storage_item_edit_modal: {
    itemId: string;
    onClose: () => void;
  };
  /**
   * The product page. The record names a shelf and a catalogue product: a
   * module that owns a fact about that pair (putaway capacity) says it here.
   */
  item_detail_extra: {
    item: Item;
  };
  /**
   * The "cook a batch for stock" sheet on a culinary recipe's page. The page
   * owns when it is open; the production module draws it and creates the
   * snapshot recipe and the DRAFT order. ``servings`` is what one batch yields.
   */
  recipe_cook_for_stock: {
    open: boolean;
    onClose: () => void;
    recipe: { id: string; name: string; servings: number };
  };
  /**
   * A trade add-on's panel on a production recipe's page, below its tabs (a
   * calculator working from one base ingredient). ``recipe.meta_data`` carries
   * the add-on's fields under its name; it writes them through its own
   * endpoint, which calls ``maker_api``.
   */
  maker_recipe_extra: {
    recipe: MakerRecipe;
  };
  /**
   * A trade add-on's section on a production batch's page, below its stock
   * moves (a log of smoking temperatures or gravity readings).
   * ``order.meta_data`` carries its fields under its name.
   */
  maker_batch_extra: {
    order: ProductionOrder;
  };
  shopping_list_add_item: {
    listId: string;
    onClose: () => void;
    onSuccess: () => void;
  };
  /** Inside the AI Settings tab: per-module AI configuration. */
  settings_ai_module_config: Record<string, never>;
  /**
   * The module store (Settings → Modules), below the list, as a card of its
   * own: a module's admin settings that fit neither the AI nor the Email tab
   * (a "Food Database" card).
   */
  settings_module_card: Record<string, never>;

  /** The organization settings, under the member list: who else works in it. */
  organization_people: Record<string, never>;
  /**
   * The foot of a location's Settings tab, below the warehouse strip, for
   * type-specific content (a sensor chart on a FREEZER or FRIDGE).
   */
  storage_detail_extra: {
    storageId: string;
    storageTypeCode: string | undefined;
  };
  /**
   * Each row of the location tree, beside its name (how full a place is).
   *
   * Read one cached answer for the whole tree, so that a row costs a lookup
   * and not a request. Draw nothing on a row the module knows nothing about.
   */
  storage_tree_row_extra: {
    storageId: string;
  };
  /**
   * Under the goods that stand at a partner's places, in the partner's sheet;
   * rendered only when the partner has a place. A module that sells the goods
   * says here what sold and settles what the partner reports.
   */
  partner_goods_extra: {
    partnerId: string;
    partnerName: string;
    /** The places at the partner, the one that names them first. */
    places: { id: string; name: string; fullPath: string | null }[];
  };
  /**
   * The Settings tab of a location's page: how a warehouse module treats this
   * place (walk order, what may stand here, limits). Carries what the storage
   * register already knows, so the contributor reads only its own facts.
   * With the module off nothing renders, so the page has no empty section to
   * explain.
   */
  storage_warehouse_strip: {
    storageId: string;
    storageName: string;
    fullPath: string | null;
    /** The walk order the register holds; `null` when the place has none. */
    sequence: number | null;
  };
  /**
   * The Moves tab of a location's page: what moved through here.
   * `storage_detail_extra` is what may be stored here, in a tab of its own.
   */
  storage_moves: {
    storageId: string;
    storageTypeCode: string | undefined;
  };
  /**
   * Below a document's lines and totals on its detail page (the movement
   * ledger showing what it did to stock). The status lets a contributor stay
   * silent on a draft, which has moved nothing.
   */
  document_detail_extra: {
    documentId: string;
    documentStatus: string;
    /**
     * The document only records a movement another step already made, so it
     * carries none of its own. Left off by a caller that does not know; the
     * document then reads as an ordinary one.
     */
    stockAlreadyApplied?: boolean;
    /**
     * What modules keep on the document, each under its own name. The
     * warehouse's page always passes it.
     */
    metaData?: DocumentMetaData;
    /** Fill a field on the saved document — a confirmed one included. */
    saveMetaData?: SaveMetaData;
  };
  /**
   * Under each line of a document on its detail page, in the table and in the
   * phone's cards. A module that keeps a fact about a line (a certificate, a
   * grade) shows it here and, until the document is posted, may let the reader
   * fill it with `saveMetaData`: a field its pre-post check asks for. Render
   * nothing for a line the module knows nothing about.
   */
  document_detail_line_extra: {
    documentId: string;
    documentStatus: string;
    line: {
      id: string;
      lineNumber: number;
      itemId: string | null;
      productTemplateId: string | null;
      name: string | null;
      batchNumber: string | null;
      /** What modules keep on the line, each under its own name. */
      metaData: DocumentMetaData;
    };
    /** Fill a field on this line of the saved document. */
    saveMetaData: SaveMetaData;
  };
  /**
   * Among the document-level fields of the Receive and Issue screens and of
   * the document form (a new document, or a draft edited): a module's own
   * field or panel (a carrier's reference, a dock). A value that belongs to
   * the document goes through `setMetaData` and travels with the save. A value
   * the module keeps in its own records is saved from a `registerBeforeSubmit`
   * callback, since the document may not exist until the press that posts it.
   *
   * `lines` is the draft as it stands.
   */
  document_form_extra: {
    action: DocumentFormAction;
    /** The document the screen is about to write (`IN`, `OUT`, `SCRAP`, …). */
    documentType: string;
    partnerId: string | null;
    lines: DraftLineView[];
    /** What modules keep on the document, each under its own name. */
    metaData: DocumentMetaData;
    setMetaData: SetMetaData;
    registerBeforeSubmit: RegisterBeforeSubmit;
  };
  /**
   * On each line of the Receive and Issue screens and of the document form,
   * below the line's own fields (a certificate number, a customs code).
   * `line.metaData` holds what the module wrote, `setMetaData` writes it back
   * onto this line, and it is sent with the line. The field goes with its row:
   * withdraw a `registerBeforeSubmit` callback on unmount.
   */
  document_line_form_extra: {
    action: DocumentFormAction;
    documentType: string;
    line: DraftLineView;
    setMetaData: SetMetaData;
    registerBeforeSubmit: RegisterBeforeSubmit;
  };
  /** Document or resource detail views: approval status and actions. */
  approval_status_badge: {
    targetType: string;
    targetId: string;
    /**
     * The request on this target, as the target module's own per-target
     * endpoint answers it (documents: ``GET /approvals/documents/{id}/approval``).
     *
     * ``null`` is a settled "there is no request". ``undefined`` means the read
     * has not landed yet, and the card says nothing rather than offer a request
     * the target may already have. Leave the key out entirely and the card
     * falls back to the type-wide request list, for callers with no per-target
     * read.
     *
     * That list cannot stand in for this field: it is paginated, and the server
     * scopes it by ``approvals:read`` (one's own requests and the open ones one
     * may decide). A request missing from it would read as "no request", and
     * "Request Approval" on an approved document takes it back to the approval
     * queue in one click.
     */
    approval?: TargetApprovalRequest | null;
    /**
     * The module whose write right the request button is gated on. Omitted, it
     * is ``approvals:write``, which the generic ``POST /approvals/requests``
     * checks; a module proxying the request through its own endpoints
     * (documents, purchase_orders) names itself.
     */
    requestModule?: string;
    /**
     * One sentence on what raising a request does to the target's state, when
     * it does more than ask (a confirmed document goes back to the approval
     * queue). The button then asks first with this sentence.
     */
    requestConsequence?: string;
    /** Approve adapter; receives the note typed in the confirm dialog. */
    onApprove?: (requestId: string, notes?: string) => Promise<void>;
    /**
     * Override for the "Request approval" action. MUST be provided by a target
     * module whose request also moves the entity (documents park in
     * PENDING_APPROVAL): the generic POST /approvals/requests does not touch
     * entity state.
     */
    onRequest?: () => Promise<void>;
    /**
     * Override for the reject action, through the target module's endpoint
     * (documents return to DRAFT).
     */
    onReject?: (requestId: string, notes: string) => Promise<void>;
  };
  /**
   * Where a screen of the target module names an approval request's state: the
   * badge for ``status`` (``PENDING``, ``IN_PROGRESS``, ``APPROVED``,
   * ``REJECTED`` or ``CANCELLED``). Without the approvals module only the
   * caller's own fallback shows, if it gave one.
   */
  approval_request_badge: {
    status: string;
  };
  /**
   * On a queue card of the target module: how far the request has got through
   * its stages, and the approve / reject panel for a reader who may decide it.
   * ``onApprove`` and ``onReject`` are the target module's own endpoints, so
   * the entity moves with the decision (a document is confirmed, or returned
   * to its draft).
   */
  approval_decision_panel: {
    approval: TargetApprovalRequest;
    onApprove: (
      request: TargetApprovalRequest,
      notes?: string,
    ) => Promise<void>;
    onReject: (request: TargetApprovalRequest, notes: string) => Promise<void>;
  };
  /**
   * Above a queue of the target module: the open requests of ``targetType``
   * parked at a stage nobody can decide. They reach no decider's queue, so
   * without this section it reads as empty. ``targetHref`` is where the target
   * module shows one record.
   */
  approval_parked_requests: {
    targetType: string;
    targetHref: (targetId: string) => string;
  };
  /**
   * A tab of the partner page (`/partners/:id`), after the core's own data, in
   * `priority` order. The contribution's `tab` names it (`PartnerTab`) and the
   * component is its content. The partner carries the counts its list row
   * carries. The partner's quick-view sheet links to each tab by its `key`.
   * A tab is there only while its module is enabled.
   */
  partner_tab: {
    partner: Partner;
  };
  /**
   * The partner page's header, on every tab, after the core's own actions (a
   * new order for them). Use default-size buttons, the primary one last.
   */
  partner_header_actions: {
    partner: Partner;
  };
  /**
   * The document approval settings: what the configured threshold and types do
   * given the document workflows that exist, and a warning with the way to
   * create one when approval is asked for and none does.
   * ``approvalRequested`` is whether the settings on screen ask for approval.
   */
  document_approval_setup_notice: {
    approvalRequested: boolean;
  };
  /**
   * The timeline tab of an equipment asset: the rentals it was part of, beside
   * what the equipment module records. The bookings are the rentals module's.
   */
  asset_detail_extra: {
    itemId: string;
    itemName: string;
  };
}
