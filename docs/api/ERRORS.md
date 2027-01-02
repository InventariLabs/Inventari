# Error responses

The API answers its errors as JSON. Two kinds of refusal are plain text: a CORS
preflight for an origin, method or request header the installation does not
allow (400), and the MCP transport's refusal of a `Content-Type`, `Host` or
`Origin` (see [the envelope](#the-envelope)). This page is the contract a client
programs against: the shapes a body can take, the machine codes to branch on,
and where the per-endpoint additions are. The prose is written by hand and
changes with the code; the table of refusal codes below is
generated from the message catalogue (see [Refusal codes](#refusal-codes)). The
[OpenAPI artifact](openapi.json) lists the routes and their request/response
bodies, and the list shape of a 422, but not the coded error bodies, so this page
is the reference for those.

The error shape and the refusal codes are stable from 0.11.0. The
[compatibility policy](../subsystems/CONTRACTS_STABILITY.md) names the other
stable parts of the REST API; what it does not name as stable is experimental
and may change in a minor release. Error bodies may gain fields; a documented
`code` keeps its meaning, and a client should ignore fields it does not know.

## The envelope

A JSON error body has one top-level key, `detail` — the MCP endpoint's protocol
errors, described below, are the exception. Its value is one of three shapes:

| Shape | When | Example |
|---|---|---|
| **Coded object** | Every refusal the application raises: a service's refusal, `AppException` and its subclasses, the global `ValueError`/`IntegrityError`/LLM handlers, rate limits, unhandled 500s | `{"detail": {"code": "ITEM_NOT_FOUND", "message": "Item not found"}}` |
| **List of field errors** | A 422 from request validation (a malformed body, query or path) | `{"detail": [{"loc": ["body", "name"], "msg": "Field required", "type": "missing"}]}` |
| **Plain sentence** | Only the framework answers with one, outside the application's own handlers: a path that matches no route (404, `Not Found`), a method the route does not take (405, `Method Not Allowed`, with `Allow`) and a body it cannot decode, such as a broken multipart upload (400, `Missing boundary in multipart.`). The sentence is English and has no code. Application code never raises one: a test refuses any `HTTPException` whose `detail` is a sentence, translated or not | `{"detail": "Not Found"}` |

A client should read the object when `detail` is an object, the list when it
is an array, and fall back to the string when it is a string — that order is
the stable contract.

The MCP endpoint (`/api/v1/mcp-server/mcp`) answers part of its refusals in its
own protocol. A refused key gets the coded object. A refused tool call is an MCP
result marked `isError` whose text is `CODE: sentence`
([the module's README](../../backend/app/modules/mcp_server/README.md)). A
message the transport cannot take — an `Accept` header without
`application/json`, a body that is not a JSON-RPC message — gets a JSON-RPC
`error` object in place of `detail`. A POST whose `Content-Type` is not
`application/json` (400), and a `Host` (421) or `Origin` (403) the organization
has not allowed, are refused with a plain-text body.

The production-order refusals of the Maker module keep a lower-case `code`
and repeat it as `error`. Creating or duplicating an order, starting or
completing one and recording a run already made can answer a 422 with
`shortage_blocked`, `shortage_warning`, `insufficient_stock` or `empty_bom`,
and with the shortage list (`shortages`, plus `short_at_create` for
`insufficient_stock`) or the recipe (`recipe_id`, `recipe_name`) next to it.

## The coded object

```json
{
  "detail": {
    "code": "AI_CONNECTION_TARGET_REQUIRED",
    "message": "Choose a saved connection or a provider to test.",
    "field": "connection_id",
    "lang": "en"
  }
}
```

| Field | Always | Meaning |
|---|---|---|
| `code` | yes | Stable uppercase snake_case machine code. Branch on this, not on `message`. |
| `message` | yes | The sentence a person reads, in the request language. |
| `field` | no | The one request field at fault, when the refusal names one. |
| `lang` | no | The language `message` is written in (`en`, `pl`, `de`, `fr`, `es`, `pt`), when the refusal translated its message with the request's language. A sentence produced elsewhere (a service's own text) carries no language claim, and some handlers (the 500 and LLM 503 paths) do not stamp it even though their sentence comes from the catalogue. |
| other | no | Code-specific data, described below. |

### Request language

`Accept-Language` selects the language of catalogue messages, including the
`message` of a coded refusal and a 422 entry that came from a validator. The
default is the instance's `DEFAULT_LANGUAGE` (English unless configured). Every
one of the six languages is maintained and holds every catalogue message.

### Code-specific fields

Some codes carry the numbers a screen needs, so it does not have to parse the
sentence:

| Code | Extra fields |
|---|---|
| `AI_USAGE_LIMIT_EXCEEDED` | `limit_key`, `used`, `limit`, `period_start`, `period_end` (a 429; the organization spent its AI budget). The code is the same for both ceilings; `limit_key` says which. The `AI_USAGE_LIMIT_EXCEEDED_REQUESTS` and `_SCANS` rows of the table below are the keys of the two sentences behind it, not separate codes on this response |
| `PERIOD_CLOSED` | none; the sentence names the period |
| `STOCK_STATE_IMPOSSIBLE` | none; the message says which stock guard refused the write |
| `RATE_LIMIT_EXCEEDED` | `limit` — the ceiling that was hit, e.g. `10 per 1 minute` (see below) |
| `LLM_PROVIDER_*` | none; the message names the connection and model when both are known. A 503, except from the connection test (`POST /ai-connections/test`), which answers the same code as a 400 |

The list is not exhaustive: other refusals attach the rows they are about, for
example the stock take completion refusals (`moved_items`, `elsewhere_items`,
`awaiting_recount_items`, `unexplained_items`, `over_tolerance_items`,
`over_cap_items`), `ROLE_IN_USE` (`member_count`), `BULK_SCOPE_TOO_LARGE`
(`matched`, `limit`) and `SESSION_HELD_BY_OTHER_USER` (`held_session_id`,
`held_by`). Read the router of the code you integrate.

## Status codes and codes

The status says what class of thing went wrong; the code says which one.

| Status | Codes a client commonly branches on |
|---|---|
| 400 | The refusal's own code — `STORAGE_NOT_FOUND`, `ITEM_ALREADY_DELETED`, … (see [Refusal codes](#refusal-codes)). `VALIDATION_ERROR` only where a refusal names no catalogue key. `TEXT_HAS_A_NULL_CHARACTER` for text that holds U+0000 (`%00` in an address), in any field of any request: the database stores no such character |
| 401 | `INVALID_CREDENTIALS` (login), `TOKEN_REVOKED` and `TOKEN_ABSOLUTE_EXPIRY` (token refresh), `TOKEN_INVALID`, `INVALID_API_KEY`, `API_KEY_OWNER_INACTIVE`, and `NOT_AUTHENTICATED` — a request that carries no credential at all to an authenticated route, and a media file under `/uploads` asked for with neither a bearer token nor the sign-in cookie. The last four carry `WWW-Authenticate: Bearer`; the first three do not |
| 403 | `FORBIDDEN` (permission or missing organization), `API_KEY_SCOPE_REFUSED`, `MODULES_NOT_ENABLED` (the module is switched off for the organization), `USER_BLOCKED` |
| 404 | `NOT_FOUND`, and one code per resource: `ITEM_NOT_FOUND`, `STORAGE_NOT_FOUND`, `STOCK_TAKE_NOT_FOUND`, `STOCK_LOT_NOT_FOUND`, `RECIPE_NOT_FOUND`, `MEAL_PLAN_NOT_FOUND`, `USER_NOT_FOUND`, `AI_CONNECTION_NOT_FOUND`, … |
| 409 | `EDIT_CONFLICT` (an edit made on a copy the record has moved past), `PERIOD_CLOSED`, `STOCK_STATE_IMPOSSIBLE`, and the conflict's own code. A name already taken is one: `PARTNER_NAME_EXISTS`, `STORAGE_CONFLICT` (a location), `CATEGORY_NAME_TAKEN`, `ROLE_NAME_TAKEN`, `STORAGE_TYPE_EXISTS`, `RENTAL_KIT_NAME_TAKEN`, `RECIPE_NAME_TAKEN`, `AI_CONNECTION_NAME_TAKEN`. So is an identifier: `BARCODE_IN_USE`, `BARCODE_ALREADY_EXISTS`, `SKU_IN_USE`, `SERIAL_NUMBER_EXISTS`. Others: `APPROVAL_REQUIRED`, `RECIPE_IN_USE`, `ROLE_IN_USE`, `SOLE_ADMINISTRATOR`, `SHOPPING_LIST_NOT_EDITABLE`, `CONNECTION_STILL_BOUND`, … |
| 413 | `FILE_TOO_LARGE`, `DEMO_UPLOAD_FILE_LIMIT`, `DEMO_UPLOAD_TOTAL_LIMIT`, and `REQUEST_BODY_TOO_LARGE` — any request whose body is over the server's ceiling, answered before a route is reached |
| 422 | the list shape above; a router that refuses one field after validation answers a coded object with a `field` (`VALIDATION_ERROR`, or the refusal's own code such as `WEBHOOK_URL_SCHEME`); an interceptor's veto answers its own code (`INTERCEPTOR_ERROR` on an item update); also `APPROVAL_SCOPE_REQUIRED`, `BULK_SCOPE_TOO_LARGE` and the production shapes described under the envelope |
| 415 | `FILE_TYPE_NOT_ALLOWED` (attachments of products, assets and production runs) |
| 429 | `RATE_LIMIT_EXCEEDED`, `AI_USAGE_LIMIT_EXCEEDED`, `DEMO_SANDBOX_CAP_REACHED`, `TOO_MANY_STREAMS` |
| 500 | `INTERNAL_ERROR` — never carries an exception's own text; the log has it, under the `X-Request-ID` the response carries like every other. A PDF that could not be rendered answers `PDF_GENERATION_FAILED` |
| 502 | `EMAIL_SEND_FAILED` (the email test), `EMAIL_DELIVERY_FAILED` (a purchase order's email) |
| 503 | `LLM_PROVIDER_UNREACHABLE`, `LLM_PROVIDER_TIMEOUT`, `LLM_PROVIDER_KEY_REJECTED`, `LLM_PROVIDER_LIMIT`, `LLM_PROVIDER_MODEL_UNKNOWN`, `LLM_PURPOSE_UNBOUND`, `LABEL_RENDERER_UNAVAILABLE`, `VISION_AI_NOT_CONFIGURED`, `DATABASE_NOT_INITIALISED`, `DEMO_SANDBOX_POOL_EMPTY` |

A resource code is `RESOURCE.upper() + '_NOT_FOUND'`. A refusal with a
catalogue sentence answers the code from [Refusal codes](#refusal-codes) at
whatever status it has — `APPROVAL_WORKFLOW_NEEDS_STAGE` on a 409, not one
`APPROVAL_ERROR` for every approval refusal; the family code (`APPROVAL_ERROR`,
`WEBHOOK_URL_INVALID` — the last one on a 422 with `field: "url"`) is only what
is left when a sentence was raised without a key. Grep the backend for the
endpoint you are integrating if a code is missing from this table — the table
names the families, not every member.

## How a service refusal becomes a response

There is one way: **the service raises a domain error, and a handler in
`backend/app/main.py` turns it into the response.** The class of the error says
the status, so a router neither catches it nor decides, and one refusal answers
the same on every route. All the classes are in
`backend/app/core/exceptions.py`.

| A service raises | Status | `code` |
|---|---|---|
| `ServiceRejectionError('<key>')` | 400 | the key, upper-cased |
| `FieldRejectionError('<key>', field=...)` | 400, with `field` | the key, upper-cased |
| `UnauthenticatedRejectionError('<key>')` | 401, with `WWW-Authenticate: Bearer` | the key, upper-cased |
| `ForbiddenRejectionError('<key>')` | 403 | the key, upper-cased |
| `EntityNotFoundError('<resource>')` | 404 | `<RESOURCE>_NOT_FOUND` |
| `NotFoundRejectionError('<key>')` — a record that is there and not to be shown, such as an archived one | 404 | the key, upper-cased |
| `ConflictRejectionError('<key>')` — what is stored stands in the way: a taken name, a closed period | 409 | the key, upper-cased |
| `CodedConflictError('<key>', code='<CODE>', ...)` | 409, the other arguments as fields | `<CODE>` |
| `PeriodClosedError(sentence)` | 409 | `PERIOD_CLOSED` |
| `LimitReachedError(refusal)` — a spent limit, checked before the work | the refusal's own (429) | the refusal's own |

A request that lost a unique key to another one is replayed
([ADR-023](../adr/ADR-023-retry-the-whole-request-when-the-database-aborts-it.md))
and then answers as the second of two calls does. Where no replay gives an
answer, it is a 409 `ALREADY_SAVED`.

Code under `backend/app/services` raises these only: it imports no HTTP
exception, and the architecture lint refuses one that does.

Any other `ValueError` is a 400 `VALIDATION_ERROR`. A subclass defined in the
application speaks its own text; a built-in `ValueError` (Python's, from
parsing a UUID or a number) or a library's answers with a generic translated
sentence, and its text goes to the log only.

### What else maps an error, and why it stays

| Where | What it does | Why it is not a global handler |
|---|---|---|
| `@map_service_errors` on a route | `PermissionError` and `QuotaExceededError` → 403, `InterceptorError` → 422, `LlmPurposeUnboundError` → 503 | The operating system raises `PermissionError` too, and an interceptor's veto has no single status |
| A route that deletes or edits something a module may pin | catches `InterceptorError` and answers 409 | There the veto is about what is stored, not about the request |
| The join-by-code route (`POST /organizations/join`) | answers every 400 refusal of a code as `ORGANIZATION_NOT_FOUND` | A guessed code must not learn why it failed |
| The approvals module (`_error_mapping.py` and the routes that open or decide a request) | the same `ApprovalError` is 400 on some routes and 409 on others | Whether a broken rule is bad input or a conflict depends on the action |
| A route whose error carries data for the body — a role still held, a recipe in use, a shortage, a rental clash, a WMS session held by somebody else | builds the body from the exception | The body is the route's contract |
| File uploads | too large → 413, wrong type → 415 | The reader of the file is shared and does not know the route's limit |
| A route that parses what was sent (a column mapping, a sheet, a date) or renders a file | answers a catalogue refusal, or a 500 code of its own, naming what could not be done | The parser's or renderer's error says nothing a reader can use |
| Calls to an AI provider, and webhook addresses | word the provider's or the address's failure, as 400, 422 or 503 | The sentence and status depend on what the screen can do about it |

A router that refuses something it checked itself — a missing record it looked
up, a bad parameter — raises `NotFoundException`, `ConflictException`,
`catalogue_refusal` and the rest directly: nothing is being translated.

## Per-row refusals in a batch

A batch endpoint — a bulk add, edit, retire, archive, return or purge of
assets, or a sheet import of products, partners, assets, document lines, opening
stock or purchase order lines — answers 200 when the batch ran (201 for the bulk
add; a long product import answers 202 with a job that carries the result), and
lists the rows it refused under `errors`. Each entry says which row
(`item_id`, `row` or `index`, as the endpoint numbers them) and the sentence in
`error`. The asset operations and the sheet imports add the refusal's `code`
from the table below:

```json
{
  "updated": 1,
  "errors": [
    {"item_id": "…", "error": "The asset is still checked out. Return it on the asset's page first.", "code": "EQUIPMENT_STILL_ASSIGNED"}
  ]
}
```

`code` can be absent or `null` — a quota refusal and a value the row's own
validation turned away may carry none — and a client that finds it branches on
it, as on the envelope's.

An import lists only the first refused rows in `errors`: 20 for assets and
purchase order lines, 10 for products, partners, document lines and opening
stock. The full count is `total_errors` for purchase order lines and `failed`
for the others, and `refused_file` (`filename`, `content_base64`) holds every
refused row of the sheet with its reason, in the uploaded format.

## Refusal codes

A refusal of a business rule answers 400 — or the status its route gives it, a
403, a 404, a 409 or a 422 — and carries the reason in `code`:
the key of the sentence in the message catalogue, upper-cased
(`item_already_deleted` → `ITEM_ALREADY_DELETED`). `message` is that sentence in the
request language, so the same refusal reads differently in Polish and German
and carries the same `code`. Branch on `code`; a code does not change meaning
or spelling, and the wording of `message` may.

`VALIDATION_ERROR` is what is left when a refusal names no catalogue key: a
router that refuses a field with a `field` after validation, and an internal
error that surfaced as a 400. A 422 entry of the list shape carries the same
`code` next to `msg` when a validator refused with a catalogue key.

A few refusals carry a code of their own that is not a catalogue key, with the
data the screen needs next to it (for example `RECEIPT_EXPIRY_REQUIRED`,
`LOT_EXPIRY_CONFLICT`, `RECORD_UNIT_MISMATCH`, `CORRECTION_ITEM_MISSING` and
`SURPLUS_NEEDS_CONFIRMATION`); they are not in the table.

The table is generated from the catalogue by
`backend/scripts/generate_error_codes.py` and checked by the pre-commit hook and
the test suite, so it cannot drift from the catalogue. Regenerate it with:

`docker compose exec -T backend uv run python scripts/generate_error_codes.py > /tmp/ERRORS.md && mv /tmp/ERRORS.md docs/api/ERRORS.md`

A refusal that chooses its key at run time is listed with every key it can
choose. The message shown is the English one; `{name}` marks a value filled in
at request time. A code the global handler builds — `EDIT_CONFLICT`, for an
edit made on a copy the record has moved past — is named in the generator's
page builder beside the keys the raises contribute, so regenerating the page
keeps it.

Two families keep the lowercase codes they answered before the catalogue
existed, and the table lists them as they appear on the wire: the focus-mode
refusals and the profile-switch refusals (`unknown_module`, `already_in_focus`,
`not_in_focus`, `focus_module_always_on`, `focus_module_not_allowed`,
`module_not_allowed`, `dependency_cycle`, `dependency_closure`). They answer
`409` with `code`, `message`, `lang` and the context the message is built
from: `module` (the module refused, or the one whose requirement failed),
`unknown_modules`, `not_allowed_modules` or `modules` (a list, which the
message joins with commas), and `missing_dependency`. They are sorted after
the upper-case codes. Two refusals can share
a lowercase code (`unknown_module` is both a focus target and a profile entry
that is not registered; `dependency_cycle` likewise); the message tells them
apart.

<!-- BEGIN GENERATED REFUSAL CODES (scripts/generate_error_codes.py) -->
| Code | English message |
|---|---|
| `ACCOUNT_HAS_NO_PASSWORD` | This account has no password yet. Set one with “Forgot your password?” on the sign-in screen. |
| `ACCOUNT_INACTIVE` | This account is switched off. Ask an administrator to switch it on. |
| `AI_CONNECTION_TARGET_REQUIRED` | Choose a saved connection or a provider to test. |
| `AI_PROVIDER_INVALID` | Invalid provider. Allowed: {allowed} |
| `AI_PURPOSE_UNKNOWN` | Unknown AI purpose '{purpose}' |
| `AI_USAGE_LIMIT_EXCEEDED_REQUESTS` | The organization has used {used} of {limit} AI requests allowed for {period}. Contact your administrator to raise the limit. |
| `AI_USAGE_LIMIT_EXCEEDED_SCANS` | The organization has used {used} of {limit} label scans allowed for {period}. Contact your administrator to raise the limit. |
| `ALLOWED_HOST_INVALID` | The allowed host on line {line}, '{value}', is not a host name. Enter only the name as the Host header carries it, for example magazyn.example.com. |
| `ALLOWED_ORIGIN_INVALID` | The allowed address on line {line}, '{value}', is not an address. Enter the protocol and host as the client sends them, for example https://example.com, without a path. |
| `ANNOUNCEMENT_TYPE_INVALID` | Invalid announcement type. Allowed: {allowed} |
| `API_KEYS_LIMIT_REACHED` | The organization already has {count} active API keys, which is the maximum. Revoke one to create another. |
| `API_KEY_OWNER_INACTIVE` | The account this API key belongs to is inactive. |
| `API_KEY_PERMISSION_NOT_GRANTABLE` | An API key cannot be given {permission}: you do not hold it, or no key carries it |
| `API_KEY_PERMISSION_OUTSIDE_SCOPE` | The permission {permission} is not part of the scopes chosen for this key |
| `API_KEY_SCOPE_REFUSED` | This API key is limited to {scope} and cannot be used here |
| `API_KEY_SCOPE_UNKNOWN` | There is no API key scope called "{scope}" |
| `APPROVAL_APPROVE_INVALID_STATUS` | Only a request awaiting a decision can be approved. |
| `APPROVAL_ASSISTANT_APPROVER` | An assistant cannot be an approver: it never approves or rejects. |
| `APPROVAL_ASSISTANT_CANNOT_DECIDE` | An assistant cannot approve or reject. |
| `APPROVAL_CANCEL_INVALID_STATUS` | Only an open request can be withdrawn. |
| `APPROVAL_CANNOT_APPROVE_OWN_REQUEST` | You cannot approve your own request. |
| `APPROVAL_CANNOT_REJECT_OWN_REQUEST` | You cannot reject your own request. |
| `APPROVAL_DECISION_ALREADY_TAKEN` | Someone else has already decided on this request. |
| `APPROVAL_GRANTED_FOR_ANOTHER_HOLDER` | The approval was granted for a checkout to {holder}. Request one for this checkout. |
| `APPROVAL_NOT_STAGE_APPROVER` | You are not an approver for this stage. |
| `APPROVAL_NO_ACTIVE_WORKFLOW` | No active approval workflow is configured for this action. |
| `APPROVAL_ONLY_REQUESTER_CAN_CANCEL` | Only the person who raised the request can withdraw it. |
| `APPROVAL_REJECT_INVALID_STATUS` | Only a request awaiting a decision can be rejected. |
| `APPROVAL_REQUESTER_SCOPE_EVERYONE_WITH_NAMES` | A workflow that holds everyone names no people or roles. |
| `APPROVAL_REQUESTER_SCOPE_NAMES_NOBODY` | Choose at least one person or role, or everyone. |
| `APPROVAL_REQUEST_ALREADY_OPEN` | An approval request is already open for this record. |
| `APPROVAL_REQUEST_NOT_FOUND` | Approval request not found |
| `APPROVAL_REQUIRED_AFTER_REJECTION` | The approval for this action was rejected. Request a new one before continuing. |
| `APPROVAL_REQUIRED_FIRST` | This action needs an approval first. Request one before continuing. |
| `APPROVAL_SCOPE_CHANGED` | What this workflow would hold has changed since you opened this — read it again, and switch the workflow on if it is still what you want. |
| `APPROVAL_SCOPE_REQUIRED` | Switching a workflow on needs the scope it will hold, as shown to you — send "expected_scope", or the workflow stays off. |
| `APPROVAL_STAGE_OPEN_UNSOLVABLE` | Stage "{label}" waits for anyone holding the approvals approve permission, and nobody in this organization holds it — no request would ever be decided. Grant it to somebody, or name an approver. |
| `APPROVAL_STAGE_UNSOLVABLE` | Stage "{label}" could never be decided: none of its named approvers can see approvals. Add at least one approver who has approvals access. |
| `APPROVAL_TARGET_NOT_FOUND` | This record does not exist, so no approval can be requested for it. |
| `APPROVAL_UNKNOWN_APPROVERS` | Some of the selected approvers do not belong to this organization. |
| `APPROVAL_UNKNOWN_REQUESTERS` | Some of the selected people or roles do not belong to this organization. |
| `APPROVAL_WORKFLOW_ARCHIVED` | This workflow was deleted and is archived: its requests still show the stages they went through, so it cannot be changed or switched on again. Create a new workflow in its place. |
| `APPROVAL_WORKFLOW_DELETE_BLOCKED` | This workflow cannot be deleted while requests are waiting on it ({count}: {documents}). The person who raised a request can withdraw it, and an approver can decide it — settle them first. |
| `APPROVAL_WORKFLOW_INACTIVE` | The approval workflow behind this request is no longer active. |
| `APPROVAL_WORKFLOW_MODIFY_BLOCKED` | This workflow cannot be changed while requests are waiting on it ({count}: {documents}). The person who raised a request can withdraw it, and an approver can decide it — settle them first. |
| `APPROVAL_WORKFLOW_NEEDS_STAGE` | An approval workflow needs at least one stage. |
| `APPROVAL_WORKFLOW_NOT_FOUND` | Approval workflow not found |
| `APPROVAL_WORKFLOW_NO_STAGES` | This approval workflow has no stages configured. |
| `APPROVAL_WORKFLOW_REQUIRED_BUT_MISSING` | This needs an approval, but no active approval workflow exists for it. Create one, or drop the requirement. |
| `ASSIGNMENT_ALREADY_RETURNED` | This equipment has already been confirmed as returned — no further confirmation is needed. |
| `ASSIGNMENT_NOT_FOUND` | Assignment not found |
| `ASSISTANT_CANNOT_BE_REMOVED` | An assistant is not removed. Switch it off instead; what it did stays in the history. |
| `ASSISTANT_CANNOT_CHANGE_STOCK` | An assistant cannot change stock. It prepares a document and a person approves it. |
| `ASSISTANT_HOLDS_ROLE` | This role belongs to an assistant ({assistants}), which cannot hold: {permissions}. Give the assistant another role first. |
| `ASSISTANT_LEVEL_REFUSED` | An assistant can only have one of these levels: {levels}. The others approve. |
| `ASSISTANT_NAME_REQUIRED` | Give the assistant a name. |
| `ASSISTANT_NOT_A_PERSON` | An assistant account cannot do this. An administrator manages it. |
| `ASSISTANT_PERMISSIONS_REFUSED` | An assistant cannot hold these permissions: {permissions}. Approving, administration and settings stay with people. |
| `ATTACHMENT_FILE_TYPE_INVALID` | Invalid file type: {file_type} |
| `ATTESTATION_ASSIGNMENT_REQUIRED` | Select the asset you are reporting a problem with |
| `ATTESTATION_COMPLETE_NOT_ALLOWED` | A campaign that is {status} cannot be completed |
| `ATTESTATION_EXPIRED` | Attestation link has expired |
| `ATTESTATION_NOT_DRAFT` | This campaign is already {status} — only a draft can be launched |
| `ATTESTATION_NOT_FOUND` | Attestation link not found |
| `ATTESTATION_NO_ACTIVE_ASSIGNMENTS` | No active assignments found for the configured scope |
| `ATTESTATION_REFUSED` | This attestation link cannot accept this action. Ask the organisation that sent it for a new link. |
| `ATTESTATION_REMINDERS_NOT_ACTIVE` | Reminders can only be sent for a campaign that is running |
| `ATTESTATION_SCOPE_EXCEEDS_LIMIT` | The scope covers more than {limit} items. Narrow it, or split the attestation into smaller ones. |
| `BACKUP_ALREADY_ORDERED` | A backup is already on its way. It shows on the list when it is done. |
| `BACKUP_SERVICE_SILENT` | The backup service is not answering, so it cannot take an order. Whoever runs the server has to look at it. |
| `BARCODE_ALREADY_EXISTS` | Barcode {barcode} already exists |
| `BARCODE_IN_USE` | Barcode already in use: {barcode} |
| `BARCODE_IS_A_CARTON_CODE` | {barcode} is a carton code: it names a pack, not one piece of this product, and would count as one. |
| `BARCODE_NAMES_ONE_RECORD` | One barcode cannot name {count} records: {barcode} |
| `BARCODE_OR_ITEM_ID_REQUIRED` | barcode or item_id required |
| `BARCODE_OR_SKU_REQUIRED` | Either barcode or sku query parameter is required |
| `BOM_CYCLE_DETECTED` | Recipe cycle detected at {template_id} |
| `BOM_DEPTH_EXCEEDED` | This recipe is nested more than {max_depth} levels deep — too deep to resolve. |
| `BOM_LINE_ALREADY_EXISTS` | This recipe already lists that ingredient — a recipe line between the two products already exists. |
| `BOM_LINE_CYCLE` | This line would close a cycle: the product would become an ingredient of its own recipe. |
| `BOM_LINE_NOT_FOUND` | Recipe line not found |
| `BOM_LINE_PARENT_MISMATCH` | The line's parent product does not match the product this recipe produces |
| `BOM_LINE_SELF_REFERENCE` | A recipe line cannot reference the product itself — it would make the product an ingredient of its own recipe. |
| `BOM_LINE_UNIT_NOT_CONVERTIBLE` | This ingredient is kept in {stock_unit}, and {line_unit} cannot be read as {stock_unit}. Use a unit of the same kind, or record what one {stock_unit} weighs or holds on the product. |
| `BOM_LINE_UNIT_NOT_CONVERTIBLE` | This ingredient is kept in {stock_unit}, and {line_unit} cannot be converted to {stock_unit}. Use a unit of the same kind on the line. |
| `BRIDGE_LINE_UNIT_NOT_CONVERTIBLE` | The ingredient “{name}” is kept in {stock_unit}, and {line_unit} cannot be read as {stock_unit}. Use a unit of the same kind on its line, or record what one {stock_unit} weighs or holds on the product. |
| `BRIDGE_LINE_UNIT_NOT_CONVERTIBLE` | The ingredient “{name}” is kept in {stock_unit}, and {line_unit} cannot be converted to {stock_unit}. Use a unit of the same kind on its line. |
| `BRIDGE_YIELD_DIFFERS` | A recipe made from this source already exists for this product and makes {qty} per batch; enter that amount, or change the batch yield of that recipe first. |
| `BRIDGE_YIELD_REQUIRED` | This product is kept in {unit}, so the number of servings cannot stand for the batch yield; enter how much one batch makes in {unit}. |
| `BUILTIN_ADMIN_REQUIRED` | Only a built-in administrator can grant the administrator level |
| `CAMPAIGN_CLOSED` | This attestation campaign has been closed — your confirmation can no longer be recorded. If you still hold the equipment, please contact your organisation. |
| `CAMPAIGN_DEADLINE_PAST` | Campaign deadline must be today or later |
| `CAMPAIGN_NOT_FOUND` | Campaign not found |
| `CANNOT_BLOCK_YOURSELF` | You cannot block your own account. |
| `CANNOT_CHANGE_OWN_ROLE` | Cannot change your own role |
| `CANNOT_DEACTIVATE_YOURSELF` | You cannot deactivate your own account. |
| `CANNOT_REMOVE_YOURSELF` | Cannot remove yourself |
| `CATEGORY_DELETE_BLOCKED_BY_ITEMS` | Cannot delete category: it is in use ({count}). Move its products to another category first. |
| `CATEGORY_NAME_TAKEN` | Category with this name already exists |
| `CATEGORY_NOT_FOUND` | Category not found |
| `CATEGORY_SYSTEM_FIELD_LABEL_LOCKED` | The name of the "{field}" field belongs to the product catalog and cannot be changed. |
| `CONVERSION_NOT_FOUND` | Conversion not found |
| `CONVERSION_NOT_FOUND_OR_SYSTEM` | Conversion not found or is a system default |
| `COUNTED_QUANTITY_ABOVE_CEILING` | The counted quantity {quantity} is past what the column holds — the largest storable value is {ceiling} |
| `CURRENT_PASSWORD_INCORRECT` | Current password is incorrect |
| `CUSTOM_FIELD_REQUIRED` | The field "{field}" is required |
| `CYCLE_COUNT_NO_MATCHING_ITEMS` | No items match the schedule criteria |
| `CYCLE_COUNT_SCHEDULE_NOT_FOUND` | Cycle count schedule not found |
| `CYCLE_COUNT_SCOPE_LOCATION_REQUIRED` | storage_location_id is required in scope_filter |
| `DEMO_CREDENTIALS_LOCKED` | This is the public demo, where every email lands in a public inbox. Passwords cannot be changed or reset here, and visitors need no account. |
| `DEMO_REGISTRATION_LOCKED` | This is the public demo, where visitors need no account. Request Access is not available here — use Try the demo to look around. |
| `DEMO_SMTP_SETTINGS_LOCKED` | This is the public demo, so the mail server is fixed: every message the app would send is caught in the demo inbox. Email settings cannot be changed here. |
| `DISCREPANCY_REASON_REQUIRED` | A discrepancy reason is required |
| `DOCUMENTS_APPROVAL_WORKFLOW_MISSING` | This document needs an approval, but nobody has been set up to give it yet. Ask your administrator to set it up. |
| `DOCUMENTS_PDF_REQUIRE_CONFIRMED` | A merged PDF is produced from confirmed or completed documents only. Not printable: {numbers}. |
| `DOCUMENT_ADJUSTMENT_LINES_REFERENCE_ITEMS` | Adjustment document lines must reference existing items |
| `DOCUMENT_ADJUSTMENT_WOULD_GO_NEGATIVE` | The adjustment would take {item} below zero: current {current}, change {delta}, result {result}. |
| `DOCUMENT_ASSISTANT_CANNOT_COMMIT` | An assistant cannot confirm or complete this document. A person does that. |
| `DOCUMENT_CANCEL_INVALID_STATUS` | Only DRAFT, PENDING_APPROVAL or CONFIRMED documents can be cancelled |
| `DOCUMENT_CHANGE_AWAITING_APPROVAL` | Document {number} is waiting for approval; it can be changed once the approval is decided |
| `DOCUMENT_CHANGE_CANNOT_HOLD` | Cannot hold {name} for document {number}: {detail} |
| `DOCUMENT_CHANGE_IN_SESSION` | Document {number} is being picked or received in the warehouse right now; nothing was changed |
| `DOCUMENT_CHANGE_LINE_PICKED` | Line {line} of document {number} ({name}) is already picked, so its quantity cannot change |
| `DOCUMENT_CHANGE_NOT_CONFIRMED` | Document {number} can be changed only while it is confirmed and not completed |
| `DOCUMENT_CHANGE_NOT_CREATED_BY_MODULE` | Document {number} was not created by the {module} module, so it cannot change or cancel it |
| `DOCUMENT_CHANGE_PACKED` | Document {number} is being packed; nothing was changed |
| `DOCUMENT_CHANGE_REFUSED_BY_CHECK` | Document {number} cannot be changed: {detail} |
| `DOCUMENT_CHANGE_UNKNOWN_LINE` | The change names a line that is not on document {number} |
| `DOCUMENT_COMPLETE_INVALID_STATUS` | Cannot complete a document in “{status}” status |
| `DOCUMENT_COMPLETE_SKIPPED_LINES` | Completing would book the skipped lines as picked or received in full, with nobody having said what became of them. Skipped line numbers: {lines}. Put each one back on the list, or answer it as short with a reason, before completing |
| `DOCUMENT_COMPLETE_UNANSWERED_LINES` | Completing without an answer for every line would book the unanswered ones as delivered in full. Unanswered line numbers: {lines}. Send their quantities, or ask explicitly for them to be booked as planned |
| `DOCUMENT_CONFIRM_INVALID_STATUS` | Cannot confirm a document in “{status}” status |
| `DOCUMENT_CORRECTION_ABOVE_EXPECTED` | A correction of {quantity} exceeds the expected quantity {expected} in absolute terms. |
| `DOCUMENT_CORRECTION_BELOW_ZERO` | A correction of {delta} would take line {line} below zero — {left} of {done} is left to correct |
| `DOCUMENT_CORRECTION_BOTH_DIRECTIONS` | A transfer goes one way. Correct the lines that go up and the lines that go down separately. |
| `DOCUMENT_CORRECTION_LINES_REFERENCE_ITEMS` | Correction document lines must reference existing items |
| `DOCUMENT_CORRECTION_LOCKED` | Correction documents are locked — only notes can be changed. Attempted to change: {fields}. Cancel and create a new correction if the data is wrong. |
| `DOCUMENT_CORRECTION_MISSING_ORIGINAL` | This correction does not name the document it corrects. |
| `DOCUMENT_CORRECTION_NOT_DUPLICABLE` | A correction cannot be duplicated: it restates one document. Write a new correction of that document instead. |
| `DOCUMENT_CORRECTION_NO_LINES` | A correction needs at least one line |
| `DOCUMENT_CORRECTION_OF_A_TRANSFER` | A transfer is now corrected by another transfer. Delete or cancel this correction and correct {number} again. |
| `DOCUMENT_CORRECTION_ORIGINAL_NOT_FOUND` | The corrected document {document} was not found. |
| `DOCUMENT_CORRECTION_POSTS_NOTHING` | This document only records goods another step already took — a correction cannot move stock through it. |
| `DOCUMENT_CORRECTION_REQUIRES_COMPLETED` | Only a completed document can be corrected |
| `DOCUMENT_CORRECTION_SIGN_MISMATCH` | A correction must keep the sign of the expected difference: {quantity} against {expected}. |
| `DOCUMENT_CORRECTION_SOURCE_LACKS` | {place} holds {held} of {item}, so {quantity} more cannot be moved from there. |
| `DOCUMENT_CORRECTION_TYPE_NOT_CORRECTABLE` | Documents of this type cannot be corrected |
| `DOCUMENT_CORRECTION_WOULD_GO_NEGATIVE` | The correction would take {item} below zero: current {current}, change {delta}, result {result}. |
| `DOCUMENT_DELETE_NUMBERED` | A document that already has a number cannot be deleted — cancel it instead |
| `DOCUMENT_DELETE_REQUESTED` | Somebody asked for these goods, so the request cannot be deleted. Cancel it instead, and they will see that it was cancelled. |
| `DOCUMENT_DELETE_STATUS` | Only DRAFT documents can be deleted |
| `DOCUMENT_DELIVERY_LINES_REFERENCE_ITEMS` | Delivery document lines must reference existing items |
| `DOCUMENT_DONE_QUANTITY_ABOVE_EXPECTED` | The done quantity {quantity} exceeds the expected quantity (max {expected}). |
| `DOCUMENT_DONE_QUANTITY_NEGATIVE` | The done quantity cannot be negative: {quantity}. |
| `DOCUMENT_EXECUTION_LINE_FOREIGN` | This execution line does not belong to the document. |
| `DOCUMENT_EXECUTION_LINE_REPEATED` | Each document line can be executed only once. |
| `DOCUMENT_FIELDS_CLOSED` | A completed or cancelled document's fields can no longer change |
| `DOCUMENT_FILTER_UNKNOWN` | This filter is not available: no enabled module offers it ({name}). |
| `DOCUMENT_HELD_QUANTITY_ABOVE_RECEIVED` | The held quantity {quantity} exceeds the quantity received ({received}). |
| `DOCUMENT_HELD_QUANTITY_NEEDS_CODE` | A held quantity needs the code Damage or Quality hold. |
| `DOCUMENT_HELD_QUANTITY_NEEDS_ONE_LOT` | This line arrived in several lots, so it cannot say which one is held back. Receive it, then put that lot on hold from its batch page |
| `DOCUMENT_HELD_QUANTITY_NEEDS_RECEIPT` | Only a receipt can hold goods back. |
| `DOCUMENT_HELD_QUANTITY_NEGATIVE` | The held quantity cannot be negative: {quantity}. |
| `DOCUMENT_INSUFFICIENT_STOCK` | "{product}": insufficient stock to confirm: {available} of {needed} available, {missing} missing |
| `DOCUMENT_INSUFFICIENT_STOCK_EXPIRED` | "{product}": insufficient stock to confirm: {available} of {needed} available, {missing} missing — stock past its date cannot be issued |
| `DOCUMENT_INSUFFICIENT_STOCK_RECORD_ELSEWHERE` | Insufficient stock to confirm: {available} of {needed} available on "{document_shelf}", {missing} missing; the record "{item_name}" stands on "{record_shelf}" — point the document at that shelf, or move the record first |
| `DOCUMENT_INSUFFICIENT_STOCK_RECORD_ON_A_MODULE_PLACE` | Insufficient stock to confirm: {available} of {needed} available on "{document_shelf}", {missing} missing; the record "{item_name}" stands on "{record_shelf}", which a warehouse document cannot take from — choose a warehouse shelf for the document and move the record onto it first |
| `DOCUMENT_IS_A_CORRECTION` | This document is a correction of {number}. To change the result, correct {number} again. |
| `DOCUMENT_LINES_NEED_STOCK_ROW` | A document of type {type} takes goods off a shelf, so every line has to name the stock it takes them from — lines {lines} name only a product |
| `DOCUMENT_LINES_QUANTITY_NOT_POSITIVE` | Lines {lines} have a quantity of zero or less. Correct them before confirming. |
| `DOCUMENT_LINE_NEEDS_IDENTITY` | The document line must name a record, a product or a name. |
| `DOCUMENT_LINE_NOT_FOUND` | Document line not found |
| `DOCUMENT_LINE_QUANTITY_ABOVE_CEILING` | The quantity of {product} is past what can be stored — the largest value is {ceiling} |
| `DOCUMENT_NOT_FOUND` | Document not found |
| `DOCUMENT_ORIGINAL_LINE_MISSING` | Line {line} does not exist in document {number} |
| `DOCUMENT_PARTIAL_NEEDS_DISCREPANCY_CODE` | A partial execution needs a discrepancy code. |
| `DOCUMENT_PARTNER_MUST_BE_CUSTOMER_OR_SUPPLIER` | An issue can name a customer or a supplier |
| `DOCUMENT_PARTNER_MUST_BE_SUPPLIER_OR_MANUFACTURER` | A receipt can name a supplier, a manufacturer or a customer |
| `DOCUMENT_PARTNER_TAX_ID_REQUIRED` | Partner "{name}" has no tax ID, and this organization's documents require one to confirm. Add the tax ID on the partner, mark the partner as a private person (consumer), or turn off "Require partner tax ID" under Warehouse → Configuration. |
| `DOCUMENT_PDF_REQUIRES_CONFIRMED` | A PDF is produced from a confirmed or completed document. This one is “{status}”. |
| `DOCUMENT_POST_ALREADY_POSTED` | This document has already been posted — nothing was posted a second time. |
| `DOCUMENT_POST_CANCELLED` | This document was cancelled, so it cannot be posted. |
| `DOCUMENT_POST_WAITING_FOR_APPROVAL` | This document is already waiting for approval; the stock moves once it is approved. |
| `DOCUMENT_PRESET_UNKNOWN` | There is no preset named {name}. Available: {available} |
| `DOCUMENT_REASON_SCRAP_ONLY` | Only a scrap document can carry a scrapping reason |
| `DOCUMENT_RECEIPT_LINES_NEED_PRODUCT` | Lines {lines} name no product from your list, and a receipt puts only products into stock — pick each one from the list or add it as a new product |
| `DOCUMENT_RECORD_ON_A_MODULE_PLACE` | The record "{item_name}" stands on "{record_shelf}", but the document takes from "{document_shelf}". A warehouse document cannot take from "{record_shelf}" — choose a warehouse shelf for the document and move the record onto it first |
| `DOCUMENT_RECORD_STANDS_ELSEWHERE` | The record "{item_name}" stands on "{record_shelf}", but the document takes from "{document_shelf}" — point the document at the shelf the record stands on, or move the record first |
| `DOCUMENT_REQUEST_NEEDED_IN_THE_PAST` | The day the goods are needed by cannot be in the past. |
| `DOCUMENT_RETURN_NO_LINES` | A return needs at least one line |
| `DOCUMENT_RETURN_POSTS_NOTHING` | This document only records goods another step already took — it moved no stock, so it cannot be returned. |
| `DOCUMENT_RETURN_QUANTITY_EXCEEDS_LEFT` | A return of {quantity} is more than what is left of line {line} ({left} of {done}) |
| `DOCUMENT_RETURN_QUANTITY_NOT_POSITIVE` | The quantity returned on line {line} must be greater than zero |
| `DOCUMENT_RETURN_REQUIRES_COMPLETED` | A return can only be made against a completed document |
| `DOCUMENT_RETURN_TYPE_NOT_ELIGIBLE` | Returns can only be made against receipts, issues and transfers |
| `DOCUMENT_REWORK_WRONG_STATUS` | A document in “{status}” status cannot be reworked to draft; only a confirmed document or one awaiting approval can. |
| `DOCUMENT_SCRAP_LINES_REFERENCE_ITEMS` | Scrap document lines must reference existing items |
| `DOCUMENT_SCRAP_REASON_REQUIRED` | A scrap document says why the goods are written off: choose a reason, and with Other write it in the notes |
| `DOCUMENT_SHIPMENT_DISPATCH_ONLY` | Only a dispatch records a shipment: a carrier takes goods that leave the warehouse. |
| `DOCUMENT_SOURCE_AT_ANOTHER_PARTNER` | "{place}" stands at {partner}: its goods go out to {partner} only. Take them back home with a transfer first, or dispatch them to {partner} |
| `DOCUMENT_TAKE_BACK_NOT_ASSISTANT` | Only a document an assistant sent for approval can be taken back for correction. |
| `DOCUMENT_TEMPLATE_WRONG_MODULE` | A document template belongs to the warehouse module |
| `DOCUMENT_TRACKING_TEMPLATE_INVALID` | The tracking link for "{carrier}" must be a web address starting with https:// or http:// and containing {{tracking_number}} where the number goes. |
| `DOCUMENT_TRANSFER_LINES_REFERENCE_ITEMS` | Transfer document lines must reference existing items |
| `DOCUMENT_TYPE_INVALID` | There is no document type {type} |
| `DOCUMENT_TYPE_REQUIRES_PARTNER` | This document type requires a partner. |
| `DOCUMENT_TYPE_REQUIRES_SOURCE_LOCATION` | This document type needs a source location |
| `DOCUMENT_TYPE_REQUIRES_TARGET_LOCATION` | This document type needs a target location |
| `DOCUMENT_UNDO_BLOCKED` | This cannot be undone: {reason} Use “New correction” to change what is left instead. |
| `DOCUMENT_UNDO_HELD_BY_OPEN_DOCUMENT` | This cannot be undone yet: document {number} holds what is left of it and is not posted. Finish or cancel that document first. |
| `DOCUMENT_UNDO_HELD_GOODS` | This cannot be undone: part of the receipt is held back in quarantine. Use “New correction” to change what is on the shelf, and deal with the held goods separately. |
| `DOCUMENT_UNDO_NOTHING_LEFT` | Everything this document posted has already been reversed |
| `DOCUMENT_UNDO_POSTS_NOTHING` | This document only records goods another step already took — it moved no stock, so there is nothing to undo. |
| `DOCUMENT_UNDO_REQUIRES_COMPLETED` | Only a posted document can be undone |
| `DOCUMENT_UNDO_STOCK_USED` | This cannot be undone: later movements used the stock it posted. Use “New correction” to change what is left instead. |
| `DOCUMENT_UNDO_TYPE_NOT_SUPPORTED` | Only a receipt, an issue or a transfer can be undone |
| `DOCUMENT_UNIT_PRICE_REQUIRED` | Every line needs a unit price — missing on lines {lines} |
| `DOCUMENT_UPDATE_STATUS` | Only DRAFT documents can be updated |
| `DOCUMENT_ZONE_SPLIT_NEEDS_STOCK_UNIT` | The line for "{item_name}" is written in a unit other than the product's stock unit and cannot be split over several shelves — write it in the stock unit, or take it from one shelf |
| `EDIT_CONFLICT` | Someone else changed this after you opened it. Reload to see the current version. |
| `EQUIPMENT_ASSIGNMENT_ALREADY_ACTIVE` | Asset already has an active assignment |
| `EQUIPMENT_ASSIGNMENT_NEEDS_PERSON_OR_LOCATION` | Name the person receiving the asset or the location it is deployed to, not both |
| `EQUIPMENT_BULK_ITEM_FAILED` | This asset could not be changed. |
| `EQUIPMENT_CANNOT_CHECKOUT_GONE` | This asset cannot be issued: it has no stock left (issued out, scrapped or consumed). Bring the stock back first. |
| `EQUIPMENT_CANNOT_CHECKOUT_IN_MAINTENANCE` | Cannot check out an asset that is in maintenance; set it to Available first |
| `EQUIPMENT_CANNOT_CHECKOUT_OUT_OF_USE` | This asset is out of use after a failed inspection. Record a passing inspection to bring it back. |
| `EQUIPMENT_CANNOT_CHECKOUT_RETIRED` | Cannot check out a retired asset |
| `EQUIPMENT_DEPLOY_REQUIRES_CHECKOUT` | An asset becomes deployed by checking it out to someone. Check it out instead of setting the status. |
| `EQUIPMENT_INSPECTION_DATE_IN_FUTURE` | The date of an inspection cannot be in the future |
| `EQUIPMENT_INSPECTION_ENTRY_INVALID` | The selected rows could not be read. Refresh the list and select them again. |
| `EQUIPMENT_INSPECTION_NO_TERM` | {asset}: this plan no longer covers the asset, or the asset is retired |
| `EQUIPMENT_INSPECTION_PLAN_TARGET` | Choose either a category or one asset |
| `EQUIPMENT_INSPECTION_TOO_MANY` | Record at most {limit} assets at once |
| `EQUIPMENT_MODULE_UNAVAILABLE` | The equipment module is switched off, so nothing can be handed out |
| `EQUIPMENT_STATUS_INVALID` | Invalid status: {status} |
| `EQUIPMENT_STATUS_OUT_OF_USE` | An asset out of use after a failed inspection can only be retired. Record a passing inspection to bring it back. |
| `EQUIPMENT_STATUS_OUT_OF_USE_BY_INSPECTION` | Only a failed inspection takes an asset out of use. Record the inspection instead. |
| `EQUIPMENT_STATUS_TRANSITION_DENIED` | Cannot change status from {old} to {new} |
| `EQUIPMENT_STATUS_TRANSITION_FROM_RETIRED` | Cannot change status from {old} to {new}. Retired assets must be explicitly unretired first. |
| `EQUIPMENT_STILL_ASSIGNED` | The asset is still checked out. Return it on the asset's page first. |
| `EXTRA_COST_CURRENCY_MISMATCH` | The extra cost is in a different currency than the document. Enter it in the document's currency — converting at a rate nobody recorded would put a number in the stock value with no history behind it. |
| `EXTRA_COST_DOCUMENT_POSTED` | This receipt is already posted, so an extra cost cannot be added to it: the goods may have left the shelf and there is nothing left to charge. Issue a correction to the receipt while its period is open, or record the amount as a cost variance: it is listed with its reason and is never part of the stock value. |
| `EXTRA_COST_NOT_A_RECEIPT` | Extra costs belong on a receipt: only goods coming in can carry the cost of getting them here. |
| `FAILED_TO_READ_FILE` | Failed to read file: {error} |
| `FIELD_CANNOT_BE_CLEARED` | These fields cannot be cleared: {fields}. |
| `FIELD_MONEY_AMOUNT` | The amount of the field "{field}" must be a number |
| `FIELD_MONEY_CURRENCY` | The currency of the field "{field}" must be a 3-letter ISO 4217 code, such as EUR |
| `FIELD_MONEY_SHAPE` | The field "{field}" must hold an amount and a currency, and nothing else |
| `FIELD_MULTI_SELECT_SHAPE` | The field "{field}" must be a list of options |
| `FIELD_OPTIONS_REQUIRED` | A field of type {type} needs a non-empty list of options |
| `FIELD_OPTION_NOT_ALLOWED` | The value "{value}" is not one of the options of the field "{field}": {options} |
| `FIELD_REQUIRED` | This field is required |
| `FIELD_SELECT_SHAPE` | The field "{field}" must be a single option |
| `FILE_CONTENT_TYPE_MISSING` | The file does not say what type it is (the Content-Type header is missing). |
| `FILE_EMPTY` | The file is empty. |
| `FILE_NOT_WEBP` | This file is not a valid WebP image. |
| `FILE_SIGNATURE_MISMATCH` | File signature does not match the declared file type |
| `FILE_TOO_LARGE` | File exceeds the maximum allowed size (10 MB) |
| `FILE_TYPE_NOT_ALLOWED` | File type not allowed |
| `FILE_TYPE_NOT_ALLOWED_LIST` | File type not allowed. Allowed: {allowed} |
| `FORBIDDEN` | Access denied |
| `GROCY_FILE_NOT_GROCY` | This database is not Grocy's: it has no products, stock, locations and quantity units. Choose grocy.db from the data folder of your Grocy installation |
| `GROCY_FILE_UNREADABLE` | This file is not a database Grocy wrote. Choose grocy.db from the data folder of your Grocy installation |
| `HEX_COLOR_INVALID` | Invalid hex color: {color}. Use format #RGB or #RRGGBB |
| `HOME_SHELF_NOT_STOCK` | This location does not take stock, so it cannot be a home location. |
| `HOME_SHELF_QUARANTINE` | A quarantine location cannot be a home location: goods held back are not kept there. |
| `HOME_SHELF_RECEIVING` | A receiving area cannot be a home location: goods only wait there. |
| `IMAGE_UNREADABLE` | This file could not be read as an image |
| `IMPORT_ASSET_NAME_MISSING` | Missing asset name |
| `IMPORT_COLUMN_BELOW_ZERO` | Column "{column}": "{value}" is below zero |
| `IMPORT_COLUMN_CATEGORY_NOT_FOUND` | Column "{column}": category "{value}" not found |
| `IMPORT_COLUMN_FIELD_REQUIRED` | Column "{column}": the field is required |
| `IMPORT_COLUMN_FIELD_SHAPE` | Column "{column}": the value does not fit the field the column is mapped to |
| `IMPORT_COLUMN_LOCATION_NOT_FOUND` | Column "{column}": location "{value}" not found |
| `IMPORT_COLUMN_NOT_A_NUMBER` | Column "{column}": "{value}" is not a number |
| `IMPORT_COLUMN_NOT_IN_OPTIONS` | Column "{column}": "{value}" is not one of the choices: {options} |
| `IMPORT_COLUMN_NOT_YES_NO` | Column "{column}": "{value}" is not yes or no |
| `IMPORT_COLUMN_QUANTITY_BLANK` | Column "{column}": the quantity is empty. Fill it in, or clear the quantity mapping and choose what a file without quantities adds |
| `IMPORT_COLUMN_REASON` | Column "{column}": {reason} |
| `IMPORT_COLUMN_SKU_INVALID` | Column "{column}": "{value}" — a SKU may contain only letters, digits, dashes, underscores and slashes |
| `IMPORT_COLUMN_TOO_LONG` | Column "{column}": the text is longer than {limit} characters |
| `IMPORT_DATE_INVALID` | Column "{column}": "{value}" is not a date |
| `IMPORT_FIELD_REQUIRED_NO_COLUMN` | Field "{field}" is required and the sheet has no column for it |
| `IMPORT_FIELD_REQUIRED_UNREADABLE` | Field "{field}" is required and cannot be read from a cell |
| `IMPORT_LINE_NAME_MISSING` | Missing product name |
| `IMPORT_LOCATION_NOT_FOUND` | No location is named “{value}” |
| `IMPORT_LOCATION_UNRESOLVED` | Could not resolve storage location |
| `IMPORT_ONLY_DRAFT` | Can only import lines to DRAFT documents |
| `IMPORT_OVERWRITE_OTHER_LOCATION` | Product "{name}" has no position at "{location}", and Overwrite neither moves nor adds stock: to add it there, upload this row in the "Leave alone" mode |
| `IMPORT_OVERWRITE_SEVERAL_RECORDS` | Product "{name}" has several positions ({count}): name the location or the label code to say which one to overwrite |
| `IMPORT_PRICE_INVALID` | Column "{column}": "{value}" is not a price |
| `IMPORT_QUANTITY_NOT_POSITIVE` | Column "{column}": the quantity has to be greater than zero, "{value}" is not |
| `IMPORT_ROW_FAILED` | The row could not be imported |
| `IMPORT_TOO_MANY_ROWS` | The import has {count} rows; the limit is {limit}. Split it into smaller parts. |
| `IMPORT_UNKNOWN_UNIT` | Column "{column}": unknown unit "{value}". Known units: {units} |
| `IMPORT_WARRANTY_MONTHS_WITHOUT_PURCHASE_DATE` | Column "{column}": "{value}" counts months and the row has no purchase date. Map the purchase date, or a column with the date the warranty ends |
| `INGREDIENT_DEFAULTS_UNREADABLE_FILE` | The file could not be read. The import expects a .json or .csv file with one row per ingredient. |
| `INGREDIENT_DEFAULT_NAME_HAS_NO_KEY` | A name made only of invisible characters cannot be saved. |
| `INGREDIENT_DEFAULT_VALUE_ABOVE_CEILING` | A nutrition value of ingredient '{ingredient}' is past what can be stored — the largest is {ceiling} |
| `INSUFFICIENT_PERMISSIONS` | You do not have permission to perform this action |
| `INSUFFICIENT_QUANTITY` | Not enough stock to perform this action |
| `INTERNAL_ERROR` | An internal error occurred |
| `INVALID_API_KEY` | Invalid or expired API key |
| `INVALID_COUNTRY_CODE` | Country must be a two-letter ISO 3166-1 alpha-2 code (e.g. PL). |
| `INVALID_CURRENCY_CODE` | Currency must be a valid ISO 4217 code (e.g. PLN). |
| `INVALID_DATE` | Invalid date format |
| `INVALID_EMAIL` | Invalid email format |
| `INVALID_INPUT` | Invalid input |
| `INVALID_MAPPING_JSON` | Invalid mapping JSON |
| `INVALID_PARTNER_TYPE` | This partner type is not recognized. |
| `INVALID_PRINT_PAGE_SIZE` | Paper size must be A4 or Letter. |
| `INVALID_RESET_TOKEN` | Invalid or expired reset token |
| `INVALID_ROLE` | Invalid role. Allowed: {roles} |
| `INVALID_TEMPLATE_MODULE` | Module must be "{module}" |
| `INVALID_TIMEZONE` | Timezone must be a valid IANA zone name (e.g. Europe/Warsaw). |
| `INVALID_URL_MISSING_HOST` | Invalid URL: missing host |
| `INVALID_URL_SCHEME` | Invalid URL: must start with http:// or https:// |
| `INVALID_UUID` | Invalid UUID format |
| `INVITATION_CODE_INVALID` | Invalid or expired invitation code |
| `INVITATION_OTHER_ADDRESS` | This invitation was issued for a different email address |
| `ITEM_ALREADY_DELETED` | Item is already deleted |
| `ITEM_ARCHIVED` | Item is archived and can be restored from the archive |
| `ITEM_CURRENCY_MISMATCH` | Item currency ({item_currency}) must match organization currency ({organization_currency}) |
| `ITEM_NOT_DELETED` | Item is not deleted |
| `ITEM_NOT_FOUND` | Item not found |
| `ITEM_PRICE_ABOVE_CEILING` | Restated per {unit}, the price comes to {price}, and the most a record can keep is {ceiling}. |
| `ITEM_PURGE_REASON_REQUIRED` | A reason is required for permanent deletion in production |
| `ITEM_PURGE_REQUIRES_ARCHIVED` | Only archived items can be purged |
| `ITEM_QUANTITY_ABOVE_CEILING` | The quantity {quantity} is past what the column holds — the largest storable value is {ceiling} |
| `ITEM_QUANTITY_ABOVE_SERIALIZED_ONE` | This record carries serial number {serial_number}, so it is one unit — its quantity cannot go above 1 |
| `ITEM_QUANTITY_RAISE_IN_VIRTUAL_LOCATION` | This product stands in {location}, where stock is not counted — move it back to a shelf first, then add to it |
| `ITEM_RESTORE_QUANTITY_UNKNOWN` | Cannot restore item: the original quantity is unknown because the deletion history does not hold it |
| `ITEM_UNIT_CANNOT_BE_REMOVED` | The unit {unit} cannot be removed: a quantity without a unit says nothing. Choose another unit instead. |
| `ITEM_UNIT_CHANGE_BLOCKED_BY_STOCK` | This record holds {quantity} {current_unit}. Changing the unit to {new_unit} would relabel that number without changing what is on the shelf. Use it up or write it off first, or record the new unit on a separate record. |
| `ITEM_UNIT_DIFFERS_FROM_TEMPLATE_CONFIRMATION_REQUIRED` | {product} is kept in {template_unit}, and this quantity is given in {chosen_unit}. It will be converted into {template_unit} when saved, so confirm that {chosen_unit} is the unit you meant, or enter the quantity in {template_unit}. |
| `ITEM_UNIT_NOT_CONVERTIBLE_TO_CARD` | {product} is kept in {template_unit}, and a quantity in {chosen_unit} cannot be converted into it. Enter the quantity in {template_unit} — or, for pieces, record on the product how much one piece weighs or holds. |
| `LABEL_ALREADY_ASSIGNED` | Label already assigned |
| `LABEL_IN_USE_BY_PRODUCT` | Cannot delete a label assigned to an active product. Free the label first — the product stays — and then delete it. |
| `LABEL_SIZE_INVALID` | A label height and width must be > 0. |
| `LEFTOVERS_AMOUNT_REQUIRED` | {product} is not counted in pieces, so say how much of it you are putting away |
| `LEFTOVERS_LOCATION_HELD_BACK` | Goods only wait or are held back in that location. Choose the location the leftovers will be kept in |
| `LEFTOVERS_MORE_THAN_COOKED` | Only {left} of the {cooked} portions cooked are left to put away |
| `LEFTOVERS_PRODUCT_REQUIRED` | Name the product the leftovers go into stock as |
| `LINE_TARGET_ALREADY_RECEIVED` | This line was already received in the open receiving session; its goods stay on the shelf they were received to |
| `LINE_TARGET_RECEIPT_ONLY` | A destination can be named on receipt lines only — dispatch and transfer lines take their shelves from the document |
| `LLM_BASE_URL_LOOPBACK` | AI connection base URL targets a loopback hostname ({host}). External URLs only — ask whoever runs this installation to allow a local model server (the LLM_ALLOW_PRIVATE_NETWORKS setting). |
| `LLM_BASE_URL_NO_HOSTNAME` | AI connection base URL must include a hostname. |
| `LLM_BASE_URL_PRIVATE` | AI connection base URL targets a private or internal address ({host}). External URLs only — ask whoever runs this installation to allow a local model server (the LLM_ALLOW_PRIVATE_NETWORKS setting). |
| `LLM_BASE_URL_REFUSED` | AI connection base URL was refused. External URLs only — Set LLM_ALLOW_PRIVATE_NETWORKS=true on self-hosted installs to allow a local model server. |
| `LLM_BASE_URL_REQUIRED_FOR_HTTP_PROVIDER` | This provider is reached over HTTP, so the base URL is required — for example https://openrouter.ai/api/v1 |
| `LLM_BASE_URL_SCHEME` | AI connection base URL must use http or https. |
| `LLM_BASE_URL_UNRESOLVED` | AI connection base URL hostname "{host}" could not be resolved — check the spelling, a typo here reads as an unreachable provider. If the address is spelled right, ask whoever runs that server whether the name is published in DNS. |
| `LLM_CONNECTION_TEST_FAILED` | The connection test could not be completed. Check the address and try again. |
| `LOCATION_ARCHIVED` | '{name}' is archived — restore it first, or choose a location the lists still show |
| `LOCATION_CHAIN_STEP_INCOMPLETE` | Each step of a location chain needs an id or a name. |
| `LOCATION_LABEL_NO_CODE` | Nothing to print: none of the chosen locations has a code. Generate one in the location's settings |
| `LOCATION_NOT_INTERNAL` | '{name}' is a virtual location — goods can only be put away in real storage locations |
| `MARGIN_NEGATIVE` | The margin must be 0% or more |
| `MARGIN_TOO_HIGH` | The margin must be below 100% to give a finite price |
| `MEAL_PLAN_ALREADY_EATEN` | This product is already marked as eaten |
| `MEAL_PLAN_EMPTY` | Cannot generate a shopping list from an empty plan |
| `MEAL_PLAN_END_BEFORE_START` | The end date must not be before the start date |
| `MEAL_PLAN_ENTRY_KIND_FIXED` | A recipe cannot replace a product or a note; remove it and add the recipe |
| `MEAL_PLAN_ENTRY_ONE_THING` | A meal takes a recipe, a product with its quantity, or a note |
| `MEAL_PLAN_NO_SLOTS` | Enable at least one meal slot |
| `MEAL_PLAN_ONLY_A_PRODUCT_IS_EATEN` | Only a planned product can be marked as eaten |
| `MEAL_PLAN_PRODUCT_WITHOUT_QUANTITY` | Say how much of the product the meal takes |
| `MEAL_PLAN_START_IN_PAST` | Target start date must not be in the past |
| `MEAL_PLAN_TOO_LONG` | Plan cannot exceed {days} days |
| `MEMBER_ROLE_EXACTLY_ONE` | Provide exactly one of role or role_id |
| `META_DATA_SPELLED_TWICE` | 'meta_data' and 'metadata' name one field spelled twice. Send one of them. |
| `MODULES_NOT_ENABLED` | Module '{module_name}' is not enabled for this organization |
| `MODULES_NO_ORGANIZATION` | User not associated with any organization |
| `MODULE_DEPENDENCY_CYCLE` | Circular dependency detected involving module: '{module}' |
| `MODULE_NEEDS_NEWER_PLATFORM` | Module '{module}' requires Inventari {required} or newer; this is version {current}. |
| `NAME_HAS_NO_LATIN_FORM` | Names are matched by their Latin spelling, and no character in this one has it. Add a Latin spelling beside the name, for example in brackets. |
| `NOT_AN_EQUIPMENT_MODEL` | Not an equipment model |
| `NOT_AUTHENTICATED` | Not authenticated |
| `NOT_FOUND` | Resource not found |
| `NO_FIELDS_TO_UPDATE` | No fields to update |
| `NO_LABELS_AVAILABLE` | No labels available for printing |
| `NO_MISSING_INGREDIENTS` | No missing ingredients to add |
| `NO_VALID_IMAGES` | No valid images provided |
| `ONBOARDING_MODULES_NOT_OFFERED` | The profile '{profile}' does not offer these modules: {modules} |
| `ONBOARDING_PROFILE_UNKNOWN` | Unknown profile: '{profile}' |
| `ONLY_IMAGE_FILES_ALLOWED` | Only image files are allowed (jpg, png, gif, webp) |
| `ORDER_LINK_AMOUNT_TOO_LARGE` | This order is larger than one order can hold; lower a quantity or split it into smaller orders |
| `ORDER_LINK_BELOW_MINIMUM` | A quantity is below the smallest this product is sold in |
| `ORDER_LINK_DAY_PASSED` | That day can no longer be ordered for |
| `ORDER_LINK_DAY_TOO_FAR` | Orders can be placed at most a year ahead |
| `ORDER_LINK_DEAD` | This link no longer works |
| `ORDER_LINK_NO_EMAIL` | The customer has no e-mail address |
| `ORDER_LINK_NO_LINK` | This customer has no working link |
| `ORDER_LINK_NO_MAIL` | No mail leaves this installation; copy the link instead |
| `ORDER_LINK_ORDER_CHANGED` | An order was already received with different contents; check your orders before sending again |
| `ORDER_LINK_ORDER_CLOSED` | The order is no longer waiting |
| `ORDER_LINK_ORDER_CONFIRMED` | The order is already confirmed, so it cannot be withdrawn |
| `ORDER_LINK_ORDER_NOT_FOUND` | There is no such order |
| `ORDER_LINK_PARTNER_INACTIVE` | This partner is switched off |
| `ORDER_LINK_PRODUCT_NOT_OFFERED` | One of these products is no longer offered; reload the page |
| `ORDER_LINK_PRODUCT_TWICE` | A product is named twice |
| `ORDER_LINK_QUANTITY_TOO_LARGE` | A quantity is larger than one order line can take; lower it or split the order |
| `ORDER_LINK_RESEND_ONCE_A_DAY` | The link was already sent today; try again tomorrow |
| `ORDER_LINK_RESEND_UNAVAILABLE` | The link cannot be sent from here |
| `ORGANIZATION_CURRENCY_MISSING` | Organization currency not configured |
| `ORGANIZATION_INVITE_INVALID` | This invitation can't be used. Check that you are registering with the e-mail address it was sent to, or ask for a new one. |
| `ORGANIZATION_MEMBER_LIMIT` | Organization member limit reached. Upgrade to Inventari Cloud for more slots. |
| `ORGANIZATION_NAME_REQUIRED` | Organization name cannot be empty. |
| `ORGANIZATION_NOT_FOUND` | Organization not found |
| `ORGANIZATION_REQUIRED` | Organization required |
| `OUTSIDE_EMAIL_AMBIGUOUS` | More than one account uses this email address. Sign in with your password. |
| `OUTSIDE_EMAIL_CLAIM_MISSING` | Signing in through this provider is not finished being set up here, so your email address cannot be accepted. Tell your administrator. Until it is fixed, sign in with your password. |
| `OUTSIDE_EMAIL_DOMAIN_UNVERIFIED` | Your email address is not on a domain that your organization’s directory has verified, so it cannot be connected to an account here. Sign in with your password, or ask your administrator. |
| `OUTSIDE_EMAIL_MISSING` | Your account at the sign-in provider has no email address, so it cannot be connected to an account here. Ask your administrator to add one, or sign in with your password. |
| `OUTSIDE_EMAIL_UNVERIFIED` | The sign-in provider has not verified your email address, so it cannot be connected to an account here. Sign in with your password, or ask your administrator. |
| `OUTSIDE_IDENTITY_INCOMPLETE` | The sign-in provider did not say who you are, so you cannot be signed in with it. |
| `OUTSIDE_IDENTITY_NOT_INVITED` | There is no account or invitation for this email address. Ask an administrator to invite you. |
| `OUTSIDE_IDENTITY_OTHER_SUBJECT` | This account is already connected to another account at this sign-in provider. Sign in with your password, or set one with “Forgot your password?”. |
| `OUTSIDE_IDENTITY_SEVERAL_INVITATIONS` | More than one organization has invited this email address. Open the invitation link you want to use and create your account there. |
| `OVER_RECEIPT_PAST_CEILING` | Receiving {quantity} against {basis} goes past the {ceiling}% over-receipt ceiling — nobody may receive that much |
| `OVER_RECEIPT_TOLERANCE_ABOVE_CEILING` | The over-receipt tolerance ({tolerance}%) is above the ceiling ({ceiling}%), so it could never apply. Lower the tolerance or raise the ceiling. |
| `PACKING_DOCUMENT_NOT_OPEN` | Packages can be changed only while the dispatch is confirmed and not yet completed. A completed dispatch keeps its packages as they were shipped. |
| `PACKING_EXCEEDS_DONE` | {name}: the packages hold {packed}, more than the {done} this dispatch ships. Take the difference out of the packages first, or complete with the quantity they hold. |
| `PACKING_EXCEEDS_PICKED` | {name}: only {remaining} picked and not yet packed. A package holds what was picked, and nothing that is already in another package. |
| `PACKING_NOTHING_TO_PACK` | Everything picked is already packed, so there is nothing left for a new package. |
| `PACKING_NOT_A_DISPATCH` | Only a dispatch is packed: packages hold goods leaving the warehouse. |
| `PACKING_NO_PACKAGES` | This dispatch has no packages yet, so there is no packing slip to print. Pack it first. |
| `PACKING_SCAN_NOT_IN_DOCUMENT` | {name} is not on this dispatch, so it does not go in its packages. |
| `PACKING_SCAN_UNRECOGNIZED` | No product carries the code {code}. Scan the product's own barcode, or tap its line to pack it. |
| `PAGINATION_CURSOR_INVALID` | Invalid or expired pagination cursor |
| `PARTNER_CODE_EXISTS` | Partner with code "{code}" already exists. |
| `PARTNER_DELETE_OPEN_PURCHASE_ORDERS` | Cannot delete partner: {count} open purchase order(s) reference this partner |
| `PARTNER_HAS_NO_EMAIL` | The partner has no email address. |
| `PARTNER_IMPORT_COMPANY_MISSING` | A contact person of "{company}": there is no partner of that name here, and this file adds none |
| `PARTNER_IMPORT_DUPLICATE` | Duplicate partner: "{twin}" already has this name or tax id |
| `PARTNER_IMPORT_NAME_MISSING` | Missing partner name |
| `PARTNER_NAME_EXISTS` | Partner with name "{name}" and type "{partner_type}" already exists. |
| `PARTNER_NOT_FOUND` | Partner not found |
| `PARTNER_SETTLEMENT_MORE_LEFT_THAN_THERE` | {left} of {product} left is more than the {there} the records say are there |
| `PARTNER_SETTLEMENT_NOTHING_SOLD` | Nothing sold: every product is still all there, so there is nothing to settle |
| `PARTNER_SETTLEMENT_PLACE_NOT_AT_PARTNER` | "{place}" does not stand at {partner} |
| `PARTNER_SETTLEMENT_SOLD_OR_LEFT` | Give either what sold or what is left for each product, not both |
| `PASSWORDS_TURNED_OFF` | Signing in with a password is turned off here. Use the sign-in provider’s button on the sign-in screen. |
| `PASSWORD_NEEDS_DIGIT` | Password must contain at least one digit |
| `PASSWORD_NEEDS_LOWERCASE` | Password must contain at least one lowercase letter |
| `PASSWORD_NEEDS_UPPERCASE` | Password must contain at least one uppercase letter |
| `PASSWORD_TOO_LONG` | Password may be at most {max_bytes} characters; an accented letter counts as two, a sign such as € as three, an emoji as four or more |
| `PASSWORD_TOO_SHORT` | Password must be at least 8 characters |
| `PASTED_TEXT_UNREADABLE` | The pasted text could not be read as a table. Paste rows copied from a spreadsheet, with the same number of columns in each. |
| `PASTE_EMPTY` | No rows to import — paste at least a header row and one data row |
| `PDF_GENERATION_FAILED` | PDF generation failed |
| `PERIOD_ALREADY_CLOSED` | Period {period} is already closed. |
| `PERIOD_CLOSED_FOR_CORRECTION` | Period {period} is closed, so the correction cannot be applied. Ask someone who may reopen the period. |
| `PERIOD_CLOSED_FOR_STOCK_CHANGE` | Period {period} is closed, so no stock can be recorded in it. Ask someone who may reopen the period. |
| `PERIOD_NOT_CLOSED` | Period {period} is not closed. |
| `PICKING_CANCEL_AFTER_LEFTOVERS` | Leftovers of this cooking are already in stock, so its ingredients cannot be put back |
| `PICKING_LOT_NO_LONGER_AVAILABLE` | Cannot close picking: lot {lot} can no longer give the {quantity} units picked from it |
| `PICKING_QUANTITY_ABOVE_CEILING` | The scaled amount of ingredient '{ingredient}' is past what a picking holds — the largest is {ceiling}. Choose fewer servings |
| `PICKING_SERVINGS_OUT_OF_RANGE` | Choose between 1 and {maximum} servings |
| `PICKING_TERMINATE_REASON_INVALID` | Invalid terminate reason: {reason} |
| `PIECE_UNIT_MISSING_FROM_CATALOGUE` | This installation's unit catalogue has no piece unit, so 'a quantity of what' has no answer. Name a unit explicitly, or restore the standard unit catalogue. |
| `PO_ALREADY_CANCELLED` | This purchase order is already cancelled |
| `PO_APPROVAL_RACE_CONDITION` | The approval request could not be created — it may have been handled by another action. Try again. |
| `PO_APPROVAL_WORKFLOW_MISSING` | This purchase order needs an approval, but nobody has been set up to give it yet. Ask your administrator to set it up. |
| `PO_CANCEL_COMPLETED` | Cannot cancel a completed purchase order |
| `PO_CANCEL_RECEIVED_QUANTITIES` | Cannot cancel this purchase order because quantities have been received — close the order to end it with what arrived |
| `PO_CLOSE_INVALID_STATUS` | Only a confirmed purchase order can be closed |
| `PO_CONFIRM_INVALID_STATUS` | This purchase order cannot be confirmed in its current state. |
| `PO_EMAIL_INVALID_ADDRESS` | Invalid partner email address: {email} |
| `PO_EMAIL_INVALID_STATUS` | Cannot send email for a purchase order in status {status}. Only CONFIRMED or COMPLETED are allowed. |
| `PO_HAS_NO_PARTNER` | This purchase order has no supplier to send it to. |
| `PO_IMPORT_NOT_DRAFT` | Can only import lines to DRAFT purchase orders |
| `PO_LINES_RECEIVED` | Cannot update lines: some items have already been received. Cancel the linked receipt documents first. |
| `PO_LINE_NOT_FOUND` | Purchase order line {po_line_id} not found |
| `PO_LINE_PRODUCT_TEMPLATE_NOT_FOUND` | Product template {template_id} not found |
| `PO_PARTNER_INACTIVE` | Cannot confirm the purchase order: supplier "{name}" is inactive |
| `PO_PARTNER_NOT_SUPPLIER` | Cannot confirm the purchase order: supplier "{name}" has type "{partner_type}", which is not a supplier type |
| `PO_PDF_INVALID_STATUS` | PDF can only be generated for CONFIRMED, CLOSED or COMPLETED purchase orders. Current status: {status} |
| `PO_RECEIPT_REQUIRES_CONFIRMED` | Only CONFIRMED purchase orders can create a receipt |
| `PO_RECEIVE_QUANTITY_EXCEEDS` | Quantity {quantity} exceeds the remaining {remaining} for line {line} |
| `PO_SUPPLIER_REQUIRED` | A purchase order cannot be confirmed without a supplier |
| `PO_UPDATE_NOT_DRAFT` | Only DRAFT purchase orders can be updated |
| `PRICELIST_MIN_QUANTITY_NOT_POSITIVE` | The minimum quantity must be above 0, got {min_quantity} |
| `PRICELIST_UNIT_PRICE_NOT_POSITIVE` | The unit price must be above 0, got {unit_price} |
| `PRICELIST_VALID_TO_BEFORE_VALID_FROM` | The price cannot stop being valid ({valid_to}) before it starts ({valid_from}) |
| `PRINT_JOB_NOTHING_TO_PRINT` | Nothing to print: none of the chosen labels was found |
| `PRINT_JOB_ONE_TARGET` | Send exactly one kind of label: pool labels by id, pool labels by code, or storage locations. |
| `PRINT_JOB_TOO_MANY_COPIES` | Up to {limit} copies of a label at once. |
| `PRODUCTION_ACTUAL_QTY_MUST_BE_POSITIVE` | The produced quantity must be greater than zero. |
| `PRODUCTION_ACTUAL_WITHOUT_INGREDIENTS` | The quantity that came out goes with a batch started from its ingredients; otherwise it is the quantity to make. |
| `PRODUCTION_BATCH_CHOICE_MISMATCH` | The batches chosen for {ingredient} give {chosen}, but {needed} is needed. |
| `PRODUCTION_BATCH_NOT_AN_INGREDIENT` | {ingredient} is not an ingredient of this batch. |
| `PRODUCTION_BATCH_OF_ANOTHER_PRODUCT` | Batch {batch} is not a batch of {ingredient}. |
| `PRODUCTION_BATCH_SHORT` | Batch {batch} of {ingredient} has {available} free, not the {chosen} chosen — it may be on hold, reserved or used up. |
| `PRODUCTION_BEST_BEFORE_BEFORE_MADE` | The use-by date {best_before} is before the day the batch was made ({made}). |
| `PRODUCTION_CANCEL_HAS_PORTIONS` | This batch has already put output on the shelf as ready parts, so it cannot be cancelled — finish it instead. |
| `PRODUCTION_CANCEL_NOT_DRAFT` | This batch already has status {status} — only a draft or a batch in progress can be cancelled. |
| `PRODUCTION_COMPLETE_NOT_DRAFT` | This batch already has status {status} — only a draft can be completed. |
| `PRODUCTION_ESTIMATE_FRACTION` | The quantity of {ingredient} is finer than the unit it is kept in allows: a product counted in whole pieces leaves stock in whole pieces. |
| `PRODUCTION_ESTIMATE_INGREDIENT_MISSING` | Say how much of {ingredient} went in; enter 0 if none did. |
| `PRODUCTION_ESTIMATE_INGREDIENT_TWICE` | An ingredient is listed more than once. |
| `PRODUCTION_ESTIMATE_NOTHING` | Nothing was put in, so there is no output to estimate. |
| `PRODUCTION_ESTIMATE_NOT_A_GROUP` | {ingredient} is not a class of the recipe, so no other product can stand in for it. |
| `PRODUCTION_ESTIMATE_NOT_IN_RECIPE` | {ingredient} is not an ingredient of this recipe. |
| `PRODUCTION_ESTIMATE_NO_WEIGHT` | The output cannot be estimated by weight: nothing says what {ingredient} weighs. Give the product a weight per unit, or estimate by the limiting ingredient. |
| `PRODUCTION_ESTIMATE_TOO_LARGE` | These quantities give more output than a batch can hold. |
| `PRODUCTION_ESTIMATE_UNIT` | The unit entered for {ingredient} cannot be converted to the unit of the recipe. |
| `PRODUCTION_FINISH_BELOW_PORTIONS` | This batch has already put {made} on the shelf as ready parts, so it cannot finish with less than that. |
| `PRODUCTION_GOOD_BATCH_NOT_CLOSED` | Only a finished batch can be marked as an especially good batch: until it closes, nobody knows how it turned out. |
| `PRODUCTION_NEEDS_PERIOD_REVERSED` | The period ends before it starts |
| `PRODUCTION_NEEDS_SCOPE` | The needs of planned batches are read for one batch, or for both ends of a period |
| `PRODUCTION_NO_RECIPE` | No recipe for this product — create a recipe first |
| `PRODUCTION_OUTPUT_BATCH_MISSING` | This batch was saved without a label number, so there is nothing to hold or release. |
| `PRODUCTION_OUTPUT_QUARANTINE` | A quarantine location cannot take what a batch makes: goods held back are not kept there. Choose the location they will be kept in. |
| `PRODUCTION_OUTPUT_RECEIVING` | A receiving area cannot take what a batch makes: goods only wait there. Choose the location they will be kept in. |
| `PRODUCTION_OVERPRODUCTION_DISABLED` | Overproduction is disabled in settings — this batch cannot produce more than planned. |
| `PRODUCTION_PLANNED_FROM_INGREDIENTS` | The quantity of this batch is estimated from its ingredients. Plan a new batch to change what goes in. |
| `PRODUCTION_PORTION_ABOVE_PLAN` | A ready part cannot take the batch above its plan ({planned}) — what comes out beyond it is put on the shelf when the batch finishes. |
| `PRODUCTION_RECIPE_NOT_FOUND` | This recipe was not found in this organization — it may have been deleted |
| `PRODUCTION_RECIPE_PRODUCT_MISMATCH` | This recipe does not belong to this product |
| `PRODUCTION_RECORD_NOT_COMPLETED` | A batch record exists only for a finished batch. |
| `PRODUCTION_REVERSE_NOT_COMPLETED` | This batch is {status}, so there is nothing to take back — only a finished batch can be undone. |
| `PRODUCTION_REVERSE_OUTPUT_USED` | This batch cannot be undone: some of what it made has already left its location. Record a stock correction for what is left instead. |
| `PRODUCTION_RUN_NOT_IN_PROGRESS` | This batch has status {status} — only a batch in progress can take ready parts, have its steps ticked off or be finished. |
| `PRODUCTION_RUN_ONE_SIZE` | Size the batch one way: give the quantity to make, or the ingredients put in. |
| `PRODUCTION_START_NOT_DRAFT` | This batch already has status {status} — only a draft can be started. |
| `PRODUCTION_STEP_NOT_FOUND` | This batch has no such step. |
| `PRODUCTION_UNIT_COST_ABOVE_CEILING` | The batch costs {cost} per unit of {product}, and a stock record keeps at most {ceiling}. Record more output or correct what the batch cost before finishing. |
| `PRODUCTION_UPDATE_NOT_DRAFT` | This batch already has status {status} — only a draft can change its quantity or day; its notes stay editable. |
| `PRODUCTION_USED_DIFFERS` | What was used differs from what the batch takes: {lines}. Confirm to close the batch with these quantities. |
| `PRODUCTION_USED_NOT_IN_RUN` | {ingredient} is not an ingredient this batch takes. |
| `PRODUCTION_USED_REFUSED` | This recipe takes its ingredients as written, so a different quantity is refused: {lines}. Change its rule for differences to record what was really used. |
| `PRODUCT_LABEL_COMPOSITION_DOES_NOT_FIT` | The ingredient list does not fit a label {width} × {height} mm at the smallest letter the law allows on a package. Choose a larger label size |
| `PRODUCT_LABEL_NO_CODE` | Nothing to print: none of the chosen products has a code. Generate one on the product form |
| `PRODUCT_LABEL_TOO_NARROW` | The code {code} does not fit a label {width} mm wide: its bars need one at least {needed} mm wide. Choose a wider label size |
| `PRODUCT_LABEL_TOO_SHORT` | The label {height} mm tall is too short: after the name and the text, the bars of the code {code} are left too little height for a scanner to read. Choose a taller label size |
| `PRODUCT_MERGE_ALLERGENS_DIFFER` | Both products have a confirmed list of allergens and the lists differ. Make them match, then merge the products. |
| `PRODUCT_MERGE_BATCH_DIFFERS` | Both products have a batch '{batch}', but with different dates or a different state. Make the two batches match, then merge the products. |
| `PRODUCT_MERGE_MADE_FROM_OTHER` | One of these products is made from the other, so they cannot be one product. |
| `PRODUCT_MERGE_RECIPE_HAS_BOTH` | The recipe '{recipe}' uses both products. Remove one of the two lines from it, then merge the products. |
| `PRODUCT_MERGE_RUN_HAS_BOTH` | Batch {number} is still open and uses both products. Finish or cancel it, then merge the products. |
| `PRODUCT_MERGE_SAME` | A product cannot be merged with itself. |
| `PRODUCT_MERGE_UNITS_DIFFER` | '{kept}' is kept in {kept_unit} and '{merged}' in {merged_unit}. Only products kept in the same unit can be merged. |
| `PRODUCT_MERGE_UNSETTLED` | Both products have their own entry in '{table}' that other records depend on, so they cannot be merged. |
| `PRODUCT_TEMPLATE_NOT_FOUND` | Product template not found |
| `PRODUCT_WITH_RECORDS` | This product has stock records, so it is edited on them, in the Products list. |
| `PUBLIC_LINK_UNKNOWN` | This link does not work |
| `PURCHASE_ORDER_NOT_FOUND` | Purchase order not found |
| `PUTAWAY_CAPACITY_EXISTS` | This location already has a capacity for this product — edit the existing entry instead. |
| `PUTAWAY_NEEDS_ANOTHER_LOCATION` | The goods already stand there: choose the location they go to. |
| `PUTAWAY_RULE_NEEDS_LOCATION` | A putaway rule needs at least one location. |
| `PUTAWAY_RULE_NEEDS_MATCH_KEY` | A putaway rule needs at least one condition — a product, a category, a context tag or a storage type. |
| `PUTAWAY_RULE_TARGET_QUARANTINE` | A quarantine location cannot be a putaway rule's target: goods held back are not sent there by a rule. |
| `PUTAWAY_RULE_TARGET_RECEIVING` | A receiving area cannot be a putaway rule's target: goods only wait there. |
| `PUTAWAY_SHELF_SCAN_REQUIRED` | Scan the shelf label before the goods go on it. |
| `PUTAWAY_UNKNOWN_CONTEXT_TAG` | Unknown category group '{value}' — choose one that an existing category defines |
| `PUTAWAY_UNKNOWN_STORAGE_TYPE` | Unknown storage type '{value}' — choose one of the organization's storage types |
| `RATING_MUST_BE_1_TO_5` | Rating must be between 1 and 5 |
| `REASON_BLANK` | The reason must not be blank |
| `RECEIPT_LINE_PRODUCT_UNKNOWN` | Line {line}: no product has this id. Leave the id out and a person picks the product. |
| `RECEIPT_LINE_UNIT_UNKNOWN` | Line {line}: no unit has the symbol “{unit}”. Use a symbol from the unit list, such as kg, l or pcs. |
| `RECEIPT_NEEDS_QUARANTINE_LOCATION` | The receipt includes damaged goods or goods on a quality hold, but the document profile names no quarantine location. Set one under Warehouse → Configuration. |
| `RECEIPT_NEEDS_TARGET_LOCATION` | The receipt document has no target location. |
| `RECEIPT_SUPPLIER_AMBIGUOUS` | Several partners match “{supplier}”: {partners}. Name one by its tax number or code. |
| `RECEIPT_SUPPLIER_UNKNOWN` | No partner has “{supplier}” as its name, tax number or code. Nothing was written: ask a person to add the supplier, or name the one meant. |
| `RECEIVING_MODE_NEEDS_A_WAREHOUSE` | Only a top-level location chooses how it receives. |
| `RECIPE_COLLECTION_NOT_FOUND` | Collection not found |
| `RECIPE_COLLECTION_OWN_PARENT` | A collection cannot be its own parent |
| `RECIPE_COLLECTION_PARENT_NOT_FOUND` | Parent collection not found |
| `RECIPE_COLLECTION_UNDER_DESCENDANT` | A collection cannot be moved under its descendant |
| `RECIPE_EXTRACTION_FAILED` | The recipe could not be extracted from this page. Try again, or enter the recipe by hand. |
| `RECIPE_IMPORT_DATA_REQUIRED` | data required for json import |
| `RECIPE_IMPORT_NAME_REQUIRED` | name is required in import data |
| `RECIPE_IMPORT_SCHEMA_ORG_UNREADABLE` | The ingredients of this recipe cannot be read. Give them as a list where each ingredient is an entry of its own with a name, or add the recipe by hand. |
| `RECIPE_IMPORT_UNIT_UNKNOWN` | Ingredient '{ingredient}' uses the unit '{unit}', which this instance does not know |
| `RECIPE_IMPORT_URL_REQUIRED` | url required for url import |
| `RECIPE_INGREDIENT_CALORIES_ABOVE_CEILING` | The calories of ingredient '{ingredient}' are past what a recipe holds — the largest is {ceiling} |
| `RECIPE_INGREDIENT_PRICE_ABOVE_CEILING` | The price of ingredient '{ingredient}' is past what a recipe holds — the largest is {ceiling} |
| `RECIPE_INGREDIENT_QUANTITY_ABOVE_CEILING` | The quantity of ingredient '{ingredient}' is past what a recipe holds — the largest is {ceiling} |
| `RECIPE_INGREDIENT_UNIT_MISSING` | Ingredient '{ingredient}' has an amount but no unit |
| `RECIPE_LOSS_OUTPUT_UNWEIGHED` | A processing loss is read against what a batch weighs, and nothing says what one unit of the product made weighs. Give it a weight per unit, or state the recipe’s yield instead. |
| `RECIPE_LOSS_UNWEIGHED` | A processing loss is read against what a batch weighs, and nothing says what {ingredient} weighs. Give the product a weight per unit, or state the recipe’s yield instead. |
| `RECIPE_NOT_FOUND` | Recipe not found |
| `RECIPE_PICTURE_ADDRESS_INVALID` | The recipe's picture needs a web address that starts with http:// or https:// |
| `RECIPE_SCRAPE_EMPTY` | Jina Reader returned empty content for {url} |
| `RECIPE_SCRAPE_ENCODING_UNSUPPORTED` | Jina Reader returned compressed content that cannot be read safely. Try another import method. |
| `RECIPE_SCRAPE_FAILED` | Failed to scrape recipe from URL |
| `RECIPE_SCRAPE_FETCH_FAILED` | Jina Reader fetch failed for {url}: {error} |
| `RECIPE_SCRAPE_NO_INGREDIENTS` | The AI found no ingredients — the page may not be a recipe |
| `RECIPE_YIELD_UNKNOWN` | Nothing says what {ingredient} weighs, so how much a batch makes cannot be counted. Type how much one batch makes. |
| `REGISTER_DATE_FROM_AFTER_DATE_TO` | The start date must not be after the end date |
| `RELOCATION_BLOCKED_BY_RESERVATIONS` | Cannot move item: source stock has outstanding reservations. Release or fulfill them first. |
| `RELOCATION_DESTINATION_FOREIGN` | Cannot move item: the destination is not this organization. |
| `REMOVAL_STRATEGY_OF_SHARED_PRODUCT` | This product comes from the shared catalogue, so the order its stock leaves in is the catalogue's and cannot be changed for one organization. |
| `RENTAL_AGREEMENT_ALREADY_CONFIRMED` | The client has already confirmed this agreement |
| `RENTAL_ASSET_GONE` | This unit cannot be booked: it has no stock left (issued out, scrapped or consumed) |
| `RENTAL_ASSET_LINE_QUANTITY` | An asset line asks for one unit |
| `RENTAL_ASSET_NOT_BOOKABLE` | This unit cannot be booked |
| `RENTAL_AVAILABILITY_NEEDS_TARGET` | Ask for availability of an asset or a model |
| `RENTAL_BLOCK_WINDOW_ORDER` | The block ends before it starts |
| `RENTAL_BOOKING_CANCELLED` | This booking is cancelled |
| `RENTAL_BOOKING_NEEDS_ONE_BORROWER` | A booking names one borrower: a partner, a member, or somebody outside the system |
| `RENTAL_BORROWER_NEEDS_NAME` | A borrower outside the system has a name |
| `RENTAL_BUFFER_NEEDS_MODEL` | A buffer rule names a model |
| `RENTAL_BUFFER_NEEDS_ONE_TARGET` | A buffer rule names a model or a category, not both |
| `RENTAL_CANCEL_NOT_RESERVED` | Only a booking that has not been handed out can be cancelled |
| `RENTAL_CATALOGUE_THING_GONE` | That thing is no longer on the list |
| `RENTAL_DEPOSIT_ALREADY_RETURNED` | The deposit is already recorded as returned |
| `RENTAL_DEPOSIT_ALREADY_TAKEN` | The deposit is already recorded as taken |
| `RENTAL_DEPOSIT_KEPT_NEEDS_REASON` | Say why not all of the deposit is given back |
| `RENTAL_DEPOSIT_NONE` | This booking asks no deposit |
| `RENTAL_DEPOSIT_NOT_TAKEN` | No deposit was taken on this booking |
| `RENTAL_DEPOSIT_RETURN_TOO_MUCH` | You cannot give back more than was taken |
| `RENTAL_EXTEND_NOT_ACTIVE` | Only a reserved or handed-out booking can be extended |
| `RENTAL_EXTEND_NOT_LATER` | The new return must be later than the current one |
| `RENTAL_KIT_EMPTY` | A kit needs at least one member. |
| `RENTAL_KIT_LINE_QUANTITY` | A kit line takes one kit. |
| `RENTAL_KIT_MEMBER_NAMES_ONE_KIND` | A kit member is a unit or a model, not both. |
| `RENTAL_KIT_MEMBER_ON_TWO_LINES` | One unit is on two lines of the kit. |
| `RENTAL_KIT_NAME_TAKEN` | A kit with this name already exists. |
| `RENTAL_KIT_NEEDS_NAME` | Give the kit a name. |
| `RENTAL_KIT_NOT_FOUND` | Kit not found |
| `RENTAL_LATE_CANCEL_NEEDS_REASON` | Say why the late fee is cancelled |
| `RENTAL_LATE_FEE_ALREADY_CANCELLED` | The late fee is already cancelled |
| `RENTAL_LINE_NAMES_ONE_KIND` | A line names one asset or one model, not both |
| `RENTAL_LINK_EMAIL_NOT_SET_UP` | E-mail is not set up, so the link cannot be sent |
| `RENTAL_LINK_NEEDS_EMAIL` | The client has no e-mail address |
| `RENTAL_MODEL_LINE_NEEDS_MODEL` | A model line names a model |
| `RENTAL_MODEL_NOT_IN_FLEET` | No unit of this model is in the register. |
| `RENTAL_MOVE_NEEDS_SAME_MODEL` | A booking moves only to a unit of the same model |
| `RENTAL_MOVE_TARGET_TAKEN` | The chosen unit is not free for that booking |
| `RENTAL_NOT_PRICED` | This booking has no prices |
| `RENTAL_NO_LATE_FEE` | This booking has no late fee |
| `RENTAL_PICKUP_DUPLICATE_SCAN` | The same unit was scanned twice |
| `RENTAL_PICKUP_NOT_RESERVED` | Only a reserved booking can be handed out |
| `RENTAL_PICKUP_WINDOW_PASSED` | This booking's window is over: extend the booking, then hand it out |
| `RENTAL_PRICE_EMPTY` | Enter at least one price, deposit or late fee |
| `RENTAL_PRICE_FURTHER_DAY_NEEDS_DAY` | A price for a further day needs a price for a day |
| `RENTAL_PRICE_NEEDS_ONE_TARGET` | A price names a model or a category, not both |
| `RENTAL_PRICE_NEEDS_REASON` | Say why the price is changed |
| `RENTAL_PRICE_ONE_DEPOSIT` | A deposit is an amount or a percentage, not both |
| `RENTAL_PRICE_RULE_NOT_FOUND` | Price not found |
| `RENTAL_PROBLEM_NEEDS_MESSAGE` | Say what is wrong |
| `RENTAL_REQUEST_ALREADY_SENT` | We already have this request |
| `RENTAL_REQUEST_BAD_EMAIL` | Check the e-mail address |
| `RENTAL_REQUEST_CLOSED` | This request is already closed |
| `RENTAL_REQUEST_DAYS_OUT_OF_RANGE` | Choose days from today, at most two years ahead |
| `RENTAL_REQUEST_LINK_UNREADABLE` | The address of this request can no longer be read |
| `RENTAL_REQUEST_NEEDS_ADDRESS` | Say where to deliver |
| `RENTAL_REQUEST_NEEDS_NAME` | Give your name, and for a company also its tax number |
| `RENTAL_REQUEST_NEEDS_PHONE` | Give a phone number |
| `RENTAL_REQUEST_NOT_ANSWERED` | This request has no answer yet |
| `RENTAL_REQUEST_NOT_FREE` | {name}: not that many are free on those days |
| `RENTAL_REQUEST_NO_DELIVERY` | Delivery is not offered |
| `RENTAL_REQUEST_TOO_MANY` | Too many requests are waiting for an answer. Please call instead |
| `RENTAL_RETURN_NOT_PICKED_UP` | Only a handed-out booking can be returned |
| `RENTAL_RETURN_UNKNOWN_UNIT` | Choose the units that are coming back. |
| `RENTAL_SERVICE_NEEDS_REASON_AND_DATE` | A unit going to service says what happened and until when |
| `RENTAL_SERVICE_UNTIL_IN_PAST` | The service must end in the future |
| `RENTAL_UNIT_ON_TWO_LINES` | The same unit is on two lines of the booking |
| `RENTAL_WINDOW_ORDER` | The return must be after the pickup |
| `REORDER_MAX_BELOW_MIN` | The maximum ({max_quantity}) cannot be below the minimum ({min_quantity}) |
| `REORDER_MIN_QUANTITY_NEGATIVE` | The minimum quantity cannot be negative, got {min_quantity} |
| `REORDER_RULE_EXISTS` | This product already has a reorder rule at this location. Edit that rule, or choose another location. |
| `REORDER_RULE_NOT_FOUND` | Reorder rule not found |
| `REORDER_SAFETY_STOCK_NEGATIVE` | The safety stock cannot be negative, got {safety_stock} |
| `REPLENISHMENT_NOTHING_TO_MOVE` | There is nothing to carry from reserve: the shelf no longer has the stock, or the pick face no longer needs it. |
| `REPLENISHMENT_SHELF_SCAN_MISMATCH` | That code names another shelf: scan the reserve location the goods are taken from. |
| `REPLENISHMENT_SHELF_SCAN_REQUIRED` | Scan the reserve location you are taking the goods from. |
| `ROLE_NAME_TAKEN` | A role named "{name}" already exists in this organisation. |
| `ROLE_NOT_FOUND` | Role not found |
| `ROLE_NOT_IN_ORGANIZATION` | Role does not belong to this organization |
| `SALES_CURRENCY_RATE_REQUIRED` | Give the exchange rate for {currency} |
| `SALES_CUSTOMER_REQUIRED` | An order names a customer |
| `SALES_DISPATCH_FROM_QUARANTINE` | Orders cannot ship from a quarantine location: the goods there are held back. Choose another location. |
| `SALES_IMPORT_CUSTOMER_NOT_FOUND` | No customer called "{name}" — it is matched by name |
| `SALES_IMPORT_ORDER_SKIPPED` | This order was not made because row {row} of it cannot be read |
| `SALES_IMPORT_PRODUCT_NOT_FOUND` | No product with the code "{value}" |
| `SALES_INVOICE_ALREADY_INVOICED` | This shipment is already invoiced as {number} — reopen it before reporting anything else |
| `SALES_INVOICE_NUMBER_REQUIRED` | Give the invoice number |
| `SALES_INVOICE_REASON_REQUIRED` | A failure says why |
| `SALES_ISSUE_SENT_BACK` | The goods issue sent back from approval can still ship these goods — confirm or cancel it first |
| `SALES_ISSUE_WAITING_APPROVAL` | The goods issue is waiting for approval — its goods are reserved under it |
| `SALES_LINES_REQUIRED` | An order has at least one line |
| `SALES_LINE_IN_WAREHOUSE` | The warehouse holds these goods and they cannot be changed now: {why} |
| `SALES_LINE_NEEDS_NAME` | A line has a name |
| `SALES_LINE_SHIPPED` | {line} has already shipped, so its price and its quantity below what shipped cannot change |
| `SALES_LINE_UNIT_NOT_PRODUCT` | A product line is sold in the product’s own unit — use that unit or leave the unit empty |
| `SALES_LINK_ORDER_CANNOT_MOVE` | An order sent through a customer’s link stays with that customer |
| `SALES_MESSAGE_NOT_UNDERSTOOD` | The AI connection could not read an order from this — try again, or type the order in |
| `SALES_MESSAGE_NO_LINES` | No ordered goods were found in this message |
| `SALES_NOTHING_SHORT` | {line} is not short of anything |
| `SALES_NOTHING_TO_HAND_OVER` | Nothing is ready to hand over yet |
| `SALES_NOTHING_TO_PAY` | Nothing is left to pay on this order |
| `SALES_NOTHING_TO_RESERVE` | Nothing on the shelf to reserve right now |
| `SALES_NO_DISPATCH_LOCATION` | Choose where the goods are dispatched from |
| `SALES_OFFER_EXPIRED` | This offer was valid until {date} — set a new date to confirm it |
| `SALES_ORDER_KEY_CHANGED` | An order was already sent under this key with different contents |
| `SALES_ORDER_STALE` | Someone else changed this order — reload it and try again |
| `SALES_PAYMENT_AMOUNT_ZERO` | A payment is not zero |
| `SALES_PAYMENT_METHOD_UNKNOWN` | Choose a payment method from the list |
| `SALES_PRICE_EXISTS` | This product already has a price here — reload and edit it |
| `SALES_PRICE_LIST_EXISTS` | A price list with this name already exists |
| `SALES_PRICE_LIST_STALE` | Someone else changed this price list — reload it and try again |
| `SALES_PRICE_MISSING` | {line} has no price — enter one or set a base price |
| `SALES_PROMISE_NEEDS_CONFIRMED` | Goods are promised to a confirmed order only |
| `SALES_PROMISE_OVER_LINE` | {line} waits for {quantity} only |
| `SALES_PROMISE_OVER_SOURCE` | {number} has only {quantity} left to promise |
| `SALES_PROMISE_SOURCE_GONE` | That run or delivery cannot be promised from any more — choose again |
| `SALES_PURCHASING_OFF` | Turn purchase orders on to order from a supplier |
| `SALES_REFUSAL_NEEDS_REASON` | A refusal says why |
| `SALES_RESERVATION_REFUSED` | The goods for {line} were taken meanwhile — check the shelf and confirm again |
| `SALES_RETURN_NEEDS_NOTE` | A return with the reason "other" needs a note |
| `SALES_RETURN_OVER_SHIPPED` | {line}: only {quantity} of what was shipped can come back |
| `SALES_RUN_NEEDS_DAY` | Give the day the run is planned for |
| `SALES_STANDING_ENDS_BEFORE_START` | A standing order cannot end before its next order |
| `SALES_STANDING_STALE` | Someone else changed this standing order — reload it and try again |
| `SALES_STANDING_STARTS_IN_PAST` | The next order cannot be dated in the past |
| `SALES_STATE_FORBIDS` | An order that is {status} cannot be changed this way |
| `SALES_STOCK_LINE_NEEDS_PRODUCT` | A stock line names a product |
| `SALES_TAX_ID_REQUIRED` | Add the tax id of {name} or mark the customer as a private person before confirming — the warehouse document needs one of them |
| `SALES_TERMS_EXIST` | This customer already has terms — reload and edit them |
| `SEARCH_QUERY_EMPTY` | Type something to search for |
| `SERIAL_NAMES_ONE_RECORD` | One serial number cannot name {count} records: {serial_number} |
| `SERIAL_NUMBER_EXISTS` | Serial number already exists: {serial_number} |
| `SETTINGS_FIELD_REQUIRED` | The setting '{field}' is required |
| `SETTINGS_FIELD_UNKNOWN` | Unknown setting '{field}' |
| `SETTINGS_NUMBER_TOO_LARGE` | The setting '{path}' must be at most {limit}, got {value} |
| `SETTINGS_NUMBER_TOO_SMALL` | The setting '{path}' must be at least {limit}, got {value} |
| `SETTINGS_PAYLOAD_NOT_OBJECT` | The settings must be sent as a JSON object |
| `SETTINGS_TEXT_TOO_LONG` | The setting '{path}' must be at most {limit} characters long |
| `SETTINGS_TEXT_TOO_SHORT` | The setting '{path}' must be at least {limit} characters long |
| `SETTINGS_VALUE_NOT_ALLOWED` | The setting '{path}' must be one of: {allowed} (got {value}) |
| `SETTINGS_VALUE_NOT_ARRAY` | The setting '{path}' must be a list |
| `SETTINGS_VALUE_NOT_BOOLEAN` | The setting '{path}' must be true or false |
| `SETTINGS_VALUE_NOT_INTEGER` | The setting '{path}' must be a whole number |
| `SETTINGS_VALUE_NOT_NUMBER` | The setting '{path}' must be a number |
| `SETTINGS_VALUE_NOT_OBJECT` | The setting '{path}' must be an object |
| `SETTINGS_VALUE_NOT_STRING` | The setting '{path}' must be text |
| `SHARED_PRODUCT_EDIT` | This product comes from the shared catalogue, so it cannot be changed for one organization. |
| `SHEET_UNREADABLE` | This file could not be read as a spreadsheet. Check that it is a valid .xlsx or .csv file and try again. |
| `SHELF_LIFE_OF_SHARED_PRODUCT` | This product comes from the shared catalogue, so how long it keeps is the catalogue's and cannot be changed for one organization. |
| `SHOPPING_EXCLUSION_NAME_HAS_NO_KEY` | An exclusion needs a name; spaces or invisible characters alone cannot be saved. |
| `SHOPPING_LIST_ITEM_CATEGORY_UNKNOWN` | Unknown category (category_id: {category_id}) — the category does not exist |
| `SHOPPING_LIST_ITEM_ITEM_UNKNOWN` | Unknown product (item_id: {item_id}) — the item does not exist |
| `SHOPPING_LIST_ITEM_QUANTITY_ABOVE_CEILING` | The quantity {quantity} is past what the column holds — the largest storable value is {ceiling} |
| `SHOPPING_LIST_ITEM_QUANTITY_ROUNDS_TO_ZERO` | Quantity {quantity} rounds to zero at the store's precision — the smallest countable amount is {smallest} |
| `SHOPPING_LIST_ITEM_TEMPLATE_UNKNOWN` | Unknown product template (template_id: {template_id}) — the template does not exist |
| `SHOPPING_LIST_ITEM_UOM_UNKNOWN` | Unknown unit of measure (uom_id: {uom_id}) — the unit does not exist |
| `SHOPPING_LIST_NOTHING_TO_CONVERT` | No convertible items (all lack a product template) |
| `SHOPPING_LIST_NOT_WRITABLE` | This shopping list is no longer open and cannot be modified. Reactivate it first. |
| `SHORT_CODES_TAKEN` | These short codes are already in use in this organization: {codes} |
| `SHORT_CODE_DUPLICATE_IN_REQUEST` | Duplicate short code in request: {short_code} |
| `SHORT_CODE_INVALID_FORMAT` | Invalid code format |
| `SIGN_IN_ANSWER_INVALID` | The sign-in provider’s answer could not be accepted. Try again; if it keeps happening, tell an administrator. |
| `SIGN_IN_CLIENT_REFUSED` | The provider does not accept this client ID and secret. Copy both from the provider again. |
| `SIGN_IN_DOMAINS_REQUIRED` | Name at least one email domain, so that strangers do not become members. |
| `SIGN_IN_DOMAIN_INVALID` | “{domain}” is not an email domain. Write it like example.com. |
| `SIGN_IN_ISSUER_INSECURE` | The provider’s address has to start with https://. Plain http:// is accepted only for a server on your own network. |
| `SIGN_IN_ISSUER_MISMATCH` | The provider names itself {issuer}. Enter exactly that address, including a slash at the end if it has one. |
| `SIGN_IN_ISSUER_NEEDS_TENANT` | This is Microsoft’s address for every organization. Enter your own: https://login.microsoftonline.com/, your tenant ID, then /v2.0. |
| `SIGN_IN_ISSUER_UNREACHABLE` | The sign-in provider did not answer as expected. Check its address, or try again in a moment. |
| `SIGN_IN_ISSUER_UNSUITABLE` | This provider does not offer the kind of sign-in Inventari uses (OpenID Connect with an authorization code). |
| `SIGN_IN_PROOF_REQUIRED` | Sign in through the provider yourself first. Passwords can be turned off once that has worked with this connection. |
| `SIGN_IN_SECRET_REQUIRED` | Enter the client secret from the provider. |
| `SIGN_IN_SECRET_UNREADABLE` | The stored client secret cannot be read with this installation’s encryption key. An administrator has to enter it again. |
| `SKU_FORMAT_INVALID` | SKU may contain only letters, digits, dashes, underscores and slashes |
| `SKU_IN_USE` | SKU {sku} already belongs to another product |
| `SMTP_CONFIG_INVALID` | The email server settings are not valid: {reason} |
| `SMTP_NOT_CONFIGURED` | This organization has no email sending configured |
| `SOLE_ADMINISTRATOR` | Cannot remove the only administrator. Promote another member first. |
| `SOLE_ADMINISTRATOR` | Cannot leave the organization as the sole administrator. Please assign another admin first. |
| `SOLE_ADMINISTRATOR` | Cannot change the role of the only administrator. Promote another member first. |
| `STOCK_AS_OF_BEFORE_LEDGER` | The movement ledger starts on {starts_at}. Nothing is known before that — not zero — so a report for {as_of} would be a guess. |
| `STOCK_AS_OF_NO_HISTORY` | Nothing has moved yet, so there is no history to report on. Today’s stock levels are the only answer there is. |
| `STOCK_AS_OF_PDF_TOO_MANY` | This report has {total} products — more than the {limit} rows a printout carries. Export it as a spreadsheet instead, or pick one location to narrow it. |
| `STOCK_INSUFFICIENT_FOR_TEMPLATE` | Not enough {product} in stock: {requested} needed, {available} available |
| `STOCK_INSUFFICIENT_RECORD` | Insufficient stock for "{item}": available {available}, requested {requested}. |
| `STOCK_LAYER_UNIT_COST_ABOVE_CEILING` | The cost of {product} comes to {cost} per stock unit, and a cost layer keeps at most {ceiling}. |
| `STOCK_LAYER_VALUE_ABOVE_CEILING` | The value of {product} comes to {value}, and a cost layer keeps at most {ceiling}. |
| `STOCK_LOT_NOT_CONSUMABLE` | Batch {lot} is {status} and cannot be consumed or reserved |
| `STOCK_LOT_NOT_FOUND` | Stock lot not found |
| `STOCK_MOVES_EXPORT_TOO_MANY` | {total} movements match — more than the {limit} one sheet carries. Narrow the dates, the place or the product and export again. |
| `STOCK_PRODUCT_NOT_FOUND` | The product {product} was not found. |
| `STOCK_QUANTITY_BELOW_PRECISION` | {product}: the quantity is too small to record. Stock is kept to three decimal places of its unit, so raise the amount or keep this product in a smaller unit. |
| `STOCK_RECORD_NOT_FOUND` | The record {item} was not found. |
| `STOCK_RESERVED_OVER_QUANTITY` | That would hold more of these goods than are on the shelf. Release a reservation, or count the shelf again. |
| `STOCK_TAKE_ACTIVE_FOR_LOCATION` | An active stock take already exists for this storage location |
| `STOCK_TAKE_BULK_ITEM_ID_REQUIRED` | item_id is required for bulk count operations |
| `STOCK_TAKE_CLOSE_REQUIRES_FINALIZE` | A stock take is closed by finalising it (POST /stock-takes/{id}/complete), not by a status change |
| `STOCK_TAKE_DELETE_COMPLETED` | Can only delete draft or active stock takes |
| `STOCK_TAKE_EDIT_COMPLETED` | Cannot edit a completed or cancelled stock take |
| `STOCK_TAKE_ITEM_NOT_FOUND` | Stock take item not found |
| `STOCK_TAKE_NOT_ACTIVE` | Stock take is not active |
| `STOCK_TAKE_NOT_FOUND` | Stock take not found |
| `STOCK_TAKE_STATUS_UNCHANGEABLE` | Cannot change status from {current} to {new}. |
| `STOCK_TAKE_TOLERANCE_NOT_ALLOWED` | Accepting a difference beyond the tolerance needs the stock take approval permission. |
| `STOCK_TAKE_UNCOUNTED_ITEMS` | {count} uncounted items remaining |
| `STOCK_VALUE_COME_BACK` | Come back on {first_day}: the first value statement can be opened then. The movement ledger starts on {starts_at}. |
| `STOCK_VALUE_FIRST_DAY` | The movement ledger starts on {starts_at}. A statement needs a known evening to open on, so the first one can start on {first_day}. |
| `STOCK_VALUE_HIDDEN` | The organization does not show what its stock is worth, so there is no statement to export. Turn the stock value on in the statistics settings first. |
| `STOCK_VALUE_PERIOD_REVERSED` | The period ends before it starts. Pick an end date on or after the start date. |
| `STORAGE_ARCHIVED` | This location is archived. Restore it before storing products here. |
| `STORAGE_ARCHIVE_BLOCKED_BY_ITEMS` | Cannot archive: {count} item(s) are still stored here. Move them first or archive with a target location. |
| `STORAGE_ARCHIVE_TARGET_ARCHIVED` | Cannot move items into an archived location. |
| `STORAGE_ARCHIVE_TARGET_IS_SELF` | Cannot move items into the location being archived. |
| `STORAGE_CODE_NUMBER_NOT_HERE` | Only an ordinary location can be numbered, not an archived or virtual one |
| `STORAGE_CODE_PARENT_NOT_NUMBERED` | This location cannot be numbered on its own: the places above it do not carry their template codes yet, or it is deeper than the template goes. Number the level above it first |
| `STORAGE_CODE_TEMPLATE_INVALID` | The code template '{template}' cannot be used. Write placeholders such as {{zone}}-{{rack:02}}-{{level:02}}, with a separator between them, or a prefix of up to five letters and digits such as LOC. The placeholder names are zone, area, section, aisle, row, rack, bay, column, shelf, level, bin, slot |
| `STORAGE_CODE_TEMPLATE_NOT_TREE` | This warehouse draws random codes: give it a template with placeholders, such as {zone}-{rack:02}-{level:02}, before numbering its locations |
| `STORAGE_CODE_TEMPLATE_NOT_WAREHOUSE` | A code template belongs to a warehouse, a location at the top of the tree |
| `STORAGE_CONFLICT` | A storage location named "{name}" already exists at this level. |
| `STORAGE_CYCLE` | Moving this storage location under its own descendant would create a cycle in the location hierarchy. |
| `STORAGE_DELETE_BLOCKED_BY_CHILD_NAME` | Cannot delete storage location "{location}": its child location "{name}" would end up beside another location with the same name once it moves up a level. Rename one of them first. |
| `STORAGE_DELETE_BLOCKED_BY_MOVEMENTS` | Cannot delete storage location: {count} stock movements reference it. The movement history is immutable — archive this location instead. |
| `STORAGE_DELETE_BLOCKED_BY_REFERENCES` | Cannot delete storage location: it is still referenced by other records (constraint "{constraint}"). Archive it instead. |
| `STORAGE_DELETE_BLOCKED_BY_STOCK` | Cannot delete storage location: the stock register still holds stock here with no record standing on it. Archive this location instead, or bring its stock back to a record first. |
| `STORAGE_DELETE_CONCURRENT_MOVEMENTS` | Cannot delete storage: a concurrent transaction created stock movements referencing it. Retry to refresh the count. Original error: {error} |
| `STORAGE_DELETE_FAILED_ITEMS` | Cannot delete a storage location that contains items or that items are checked out to. Move, return or delete them first. |
| `STORAGE_LOCATION_AMBIGUOUS` | "{text}" matches {count} storage locations ({shown}). Name the path instead, for example "{example}". |
| `STORAGE_NOT_FOUND` | Storage location not found |
| `STORAGE_NO_SHORT_CODE` | Storage has no short code. Generate one first. |
| `STORAGE_OWN_PARENT` | A location cannot be its own parent. |
| `STORAGE_PARENT_ARCHIVED` | Cannot file a location under an archived location. Restore the parent first. |
| `STORAGE_PARTNER_INTERNAL_ONLY` | Only a place of your own can stand at a partner; this one is set by the system. |
| `STORAGE_RESTORE_PARENT_ARCHIVED` | Cannot restore into an archived parent location. Restore the parent first. |
| `STORAGE_SHORT_CODE_CONFLICT` | Short code '{short_code}' is already in use by another location. |
| `STORAGE_TYPE_EXISTS` | A storage location type with this code already exists |
| `STORAGE_TYPE_IN_USE` | Storage location type is in use by {count} locations |
| `STORAGE_USAGE_IMMUTABLE` | A storage location's purpose is set by the system and cannot be changed. |
| `STORAGE_VANISHED_DURING_BATCH` | Storage location {location} vanished during the batch. |
| `SUBSTITUTE_SAME_PRODUCT` | An ingredient cannot stand in for itself. Choose another product |
| `TEMPLATE_IMPORT_INVALID_FIELD` | The field "{field}" is missing or is not valid. |
| `TEMPLATE_IMPORT_NOT_JSON` | The file could not be read as a template export — it is not valid JSON. |
| `TEMPLATE_IMPORT_NOT_RENDERABLE` | The template could not be rendered: line {line}: {problem} |
| `TEMPLATE_IMPORT_UNKNOWN_PLACEHOLDERS` | The template references fields that do not exist: {placeholders}. |
| `TEMPLATE_IMPORT_WRONG_KIND` | This file is not an exported document template. |
| `TEMPLATE_IMPORT_WRONG_VERSION` | The file was exported in format version {version}; this installation reads version {supported}. |
| `TEMPLATE_IN_USE_BY_ITEMS` | Cannot delete template: it is used by {count} item(s) |
| `TEMPLATE_NOT_BUILTIN_COPY` | This template was not copied from a built-in layout |
| `TEMPLATE_NOT_SAVED_SYNTAX` | The template was not saved: line {line}: {problem} |
| `TEMPLATE_OTHER_ORGANIZATION` | Template belongs to a different organization |
| `TEXT_HAS_A_NULL_CHARACTER` | The text sent contains a null character (U+0000), which can be neither stored nor searched for. Remove it and try again. |
| `TOKEN_INVALID` | Invalid authentication token |
| `TRANSFER_CANNOT_SPLIT_SERIALIZED_RECORD` | A transfer cannot split the serialized record {serial_number}; transfer the whole record. |
| `TRANSFER_MORE_THAN_THE_RECORD_HOLDS` | The record "{item_name}" holds {available} and the line moves {requested}. Lower the line, or move the rest from another record. |
| `TRANSFER_NEEDS_TARGET_LOCATION` | The transfer document has no target location. |
| `UNIT_CONVERSION_QUANTITY_ABOVE_CEILING` | The metric amount is past what a unit conversion holds — the largest is {ceiling} |
| `UNIT_WEIGHT_OF_SHARED_PRODUCT` | This product comes from the shared catalogue, so the weight of one piece is the catalogue's and cannot be changed for one organization. |
| `UNKNOWN_BULK_ACTION` | Unknown bulk action: {action} |
| `UNSUPPORTED_EXPORT_FORMAT` | Unsupported export format: {format} |
| `UNSUPPORTED_IMPORT_FORMAT` | Unsupported import format: {format} |
| `UOM_CONVERSION_UNAVAILABLE` | Quantity in {unit} cannot be converted to the stock unit {stock_unit} |
| `UOM_NOT_FOUND` | Unit not found |
| `UOM_QUANTITY_NON_NEGATIVE` | Quantity must be non-negative |
| `UOM_QUANTITY_REQUIRES_WHOLE_NUMBER` | The unit {unit} takes whole numbers only, so {quantity} cannot be saved. Round the quantity to a whole number. |
| `UOM_QUANTITY_TOO_MANY_DECIMAL_PLACES` | The unit {unit} takes at most {places} decimal place(s), so {quantity} cannot be saved. Round the quantity to that precision. |
| `UOM_RECORD_HAS_NO_UNIT` | This record has no unit, so an amount in {unit} cannot be taken off it |
| `URL_MUST_BE_PUBLIC` | URL must point to a public host |
| `USER_BLOCKED` | Your account has been blocked. Reason: {reason} |
| `USER_EMAIL_REQUIRED` | This account has no email address, so it has no assets to show. |
| `USER_HAS_NO_ORGANIZATION` | User has no organization |
| `USER_NOT_FOUND` | User not found |
| `USER_NOT_IN_ORGANIZATION` | User does not belong to this organization |
| `USE_BY_NEEDS_OPEN_PACKAGE` | The record "{item_name}" is sealed, so it has no use-by to set. Open it first; until then it is judged by the batch's date. |
| `USE_PARTIALLY_MORE_THAN_LEFT` | The record "{item_name}" holds {available} of this package and {requested} was given as left. Say how much is left, which cannot be more than there is. |
| `USE_PARTIALLY_NEEDS_COUNTED_UNIT` | "{item_name}" is kept in a measured unit, so there is no package to open. Take what you use from the quantity. |
| `USE_PARTIALLY_PACK_HAS_NO_MEASURE` | "{item_name}" is counted in packs and the product does not say how much one holds, so only "opened" or "finished" can be recorded. |
| `USE_PARTIALLY_SERIALIZED` | The serialized record {serial_number} cannot be opened and split; use it whole. |
| `VALIDATION_EMAIL` | Not a valid e-mail address |
| `VALUE_OUT_OF_RANGE` | A value in the request is too large or out of range to be saved or searched for. Correct it and try again. |
| `VISION_AI_NOT_CONFIGURED` | No AI connection has been chosen for image recognition yet. Choose one in Settings → AI Connections. |
| `VISION_UNSUPPORTED_IMAGE_TYPE` | The file "{filename}" is not an accepted image type ({content_type}). Accepted: {accepted}. |
| `WEBHOOK_EVENT_TYPES_UNKNOWN` | This installation does not send these events: {events}. Remove them from the webhook and save again. |
| `WEBHOOK_URL_MALFORMED` | This is not a valid web address. Enter a full address such as https://example.com/hook. |
| `WEBHOOK_URL_NO_HOSTNAME` | The webhook address must include a host name, for example https://example.com/hook. |
| `WEBHOOK_URL_SCHEME` | Only {schemes} addresses are allowed for webhooks. |
| `WMS_BARCODE_REQUIRED` | Scan a barcode first. |
| `WMS_CANCEL_SESSION_IS_PACKED` | {name}: a package already holds {packed} of what was picked. Take it out of the package first, then cancel the session. |
| `WMS_CANNOT_COMPLETE_DESTINATION_NOT_SCANNED` | The session cannot be completed: the destination location has not been scanned yet. |
| `WMS_CANNOT_COMPLETE_LINES_PENDING` | The session cannot be completed: {count} line(s) are still pending. |
| `WMS_CANNOT_COMPLETE_NO_LINES` | The session cannot be completed: it has no lines. |
| `WMS_DOCUMENT_NOT_CONFIRMED` | The document was not found or is not confirmed. |
| `WMS_DOCUMENT_TYPE_NOT_SUPPORTED` | This session does not handle documents of type {document_type}. |
| `WMS_LINE_DOCUMENT_CLOSED` | Document {number} is “{status}”, so its lines in this session can no longer be changed. |
| `WMS_LINE_NOT_FOUND` | The session line was not found. |
| `WMS_LINE_NOT_PENDING` | The session line was not found or is no longer pending. |
| `WMS_LOT_PARTS_DO_NOT_ADD_UP` | The lots do not add up to the quantity received |
| `WMS_LOT_PART_NEEDS_EXPIRY` | Every lot of this product needs an expiry date |
| `WMS_NOTHING_TO_UNDO` | This line has nothing recorded to undo. |
| `WMS_PICK_DOCUMENT_IN_OWN_SESSION` | Document {number} is already being picked in your own session, so the picking session was not started. |
| `WMS_PICK_DOCUMENT_IN_SESSION` | Document {number} is already being picked in another session (opened by {owner}), so the picking session was not started. |
| `WMS_PICK_DOCUMENT_NOT_CONFIRMED` | Document {number} is not confirmed, so the picking session was not started. Only confirmed documents can be picked. |
| `WMS_PICK_DOCUMENT_NOT_DISPATCH` | Document {number} is not a dispatch, so the picking session was not started. Only dispatches can be picked together. |
| `WMS_PICK_DOCUMENT_NOT_FOUND` | Document {document} was not found in this organization, so the picking session was not started. |
| `WMS_QUANTITY_ABOVE_EXPECTED` | The quantity cannot exceed the expected quantity. |
| `WMS_QUANTITY_CANNOT_BE_NEGATIVE` | The quantity cannot be negative. |
| `WMS_SESSION_HELD_BY_OTHER_USER` | Another user has an active session on this document (opened by {owner}). |
| `WMS_SESSION_NOT_FOUND` | The active session was not found. It may have been completed or cancelled. |
| `WMS_SESSION_NOW_HELD_BY` | This session is now held by {owner}; scans are no longer accepted from here. |
| `WMS_SHORT_BELOW_SCANNED` | The final quantity cannot be below the scanned quantity ({scanned}); to record less, say the count replaces the scans. |
| `WMS_SHORT_PICK_NEEDS_OUTCOME` | A line picked short needs a reason: Shortage owes the rest on a backorder, any other reason closes the gap. |
| `WMS_SKIP_LINE_IS_PACKED` | {name}: a package already holds {packed} of what was picked. Take it out of the package first, then skip the line. |
| `WMS_UNDO_LINE_IS_PACKED` | {name}: a package already holds {packed} of what was picked. Take it out of the package first, then undo the pick. |
| `already_in_focus` | Organization is already focused on '{module}'. |
| `dependency_closure` | Module '{module}' requires '{missing_dependency}', which is not registered. |
| `dependency_cycle` | Circular dependency detected involving module: '{module}' |
| `dependency_cycle` | Circular dependency detected among modules: {modules} |
| `focus_module_always_on` | Module '{module}' is always on and cannot be the single focus. |
| `focus_module_not_allowed` | Module '{module}' is not enabled for this organization. |
| `module_not_allowed` | Modules not allowed for this organization: {not_allowed_modules} |
| `not_in_focus` | Organization is not in single-module focus mode. |
| `unknown_module` | Module '{module}' is not registered. |
| `unknown_module` | Profile references modules that are not registered: {unknown_modules} |
<!-- END GENERATED REFUSAL CODES -->

## 429 Too Many Requests

Rate limits answer with the same coded object as everything else:

```json
{
  "detail": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests. Try again later.",
    "limit": "10 per 1 minute",
    "lang": "en"
  }
}
```

The response carries the `limit` that was hit in the body. The `message` is in
the request's language whichever limit refused it — a route's own or the
default one, which refuses before the route is reached. The limiter does
not add `X-RateLimit-*` or `Retry-After` headers; wait before retrying,
because a request retried inside the same window is refused again.

`AI_USAGE_LIMIT_EXCEEDED` is a different 429: the request is not rate-limited,
the organization's configured AI budget is spent. Its fields (see above) say
what was used, against which ceiling, and for which period; retrying sooner
than the next period's start does not help.

## 422 validation errors

FastAPI's validation envelope is a list, one entry per bad field:

```json
{
  "detail": [
    {
      "type": "greater_than",
      "loc": ["body", "quantity"],
      "msg": "Input should be greater than 0",
      "input": -1,
      "ctx": {"gt": 0}
    }
  ]
}
```

`loc` is the path to the field (`["body", "line", 2, "quantity"]` for a nested
list), `msg` is the translated sentence where the catalogue carries one, and
`lang` and `code` are added to an entry whose refusal came from a validator
(`ServiceRejectionError`). The frontend's `extractApiError` reads the `msg` of
the first entry, and prefixes it with the field's name where the caller gives
one for the last segment of its `loc`.

## Where the code is written

- `backend/app/core/exceptions.py` — the domain errors a service raises, the
  HTTP exceptions a router raises (`AppException`, `NotFoundException`,
  `ForbiddenException`, `ConflictException`, `ValidationException`,
  `UnprocessableException`) and `map_service_errors`.
- `backend/app/main.py` — the global handlers for the domain errors and any
  other `ValueError`, `IntegrityError`, unhandled exceptions, request
  validation and LLM failures.
- `backend/app/core/limiter.py` — the 429 handler.
- Each router for its domain's codes.
