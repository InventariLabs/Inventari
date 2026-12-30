# Roles and permissions

Custom roles are org-scoped bundles of permission strings. A user's effective
set is resolved in this order (`resolve_permission_strings_async` in
`app/services/permissions_service.py`; the administrator bypass in step 1 is
`UserContextDTO.has_permission`, which every guard asks first):

1. A built-in **administrator** (`User.role == 'admin'`) holds everything.
2. A user with **custom roles** assigned in the organization holds exactly the
   permissions of those roles — the built-in level is not added on top.
   Assigning a role is a deliberate narrowing: a manager given a restricted
   custom role keeps only what that role grants.
3. A user with **no** custom role row falls back to the built-in level on
   `User.role`, which is where the module manifests' `default_roles` land.

## `system:config:write` is administrator access

Creating a role, changing its permissions and assigning it to a user are all
gated by `system:config:write` (`backend/app/api/roles.py`). The catalogue a
role may draw from is not narrowed by what the creator holds, so anyone with
`system:config:write` can create a role carrying `admin:access`, assign it to
themselves, and hold administrator access from that moment on.

**This is delegation working as designed, and it is written down here so it
is a decision rather than a discovery.** `system:config:write` already covers
module toggles, organization settings and the role catalogue itself; a
permission that decides which permissions exist is not meaningfully weaker
than the ones it hands out.

Three consequences worth stating plainly:

- **Granting `system:config:write` is granting administrator access.** Treat
  the two as the same when deciding who gets it. A "settings manager" role
  that is not meant to be an administrator does not exist today.
- **The audit trail is what distinguishes them.** Creating a role, changing
  its permissions, renaming it, assigning it and deleting it each write a row
  to the organization's audit log, naming the actor and what the role carried
  at that moment — `role` entries for the catalogue, an `org_member` entry for
  the assignment, since who holds what is a fact about a person. A
  permission added to a role its editor already holds is therefore a row an
  administrator can read on Settings → Audit Log, even though nothing refuses
  it. Handing oneself a role is refused: the members endpoint does not let a
  member change their own role.
- **The scope is the permission catalogue, not the built-in bypass.** A
  custom role carrying `admin:access` grants the permission; it does not turn
  its holder into a built-in administrator, and `require_permission` keeps its
  admin short-circuit for `User.role == 'admin'` alone. The catalogue still
  lets the holder grant themselves any *permission* an endpoint asks for, but
  the built-in level is not a permission: only a member whose `User.role` is
  `admin` may give it, by inviting somebody as an administrator or by changing
  their role, and a custom-role holder who tries is refused. The same level is
  what the last-administrator guard counts: nobody, custom administrator
  included, can remove or lower the organization's last built-in
  administrator, and that administrator cannot leave it. Opening another
  organization's invitation is refused the same way unless they are the
  organization's only member.

The alternative — capping role creation at the creator's own permission set,
the way sudo-style delegation usually works — is a product decision, not a
defect, and would change what existing installations can do. It is deliberately
not implemented.

## A module's read admits the core registers its screens show

A custom role may hold a module's read and not the core reads. The module's
own screens still show core data: the equipment register names the location
and category of every asset, lists the module's archived records and prints
their labels; the warehouse's codes page builds its table from the location
register. Those core **reads** therefore admit the module's read on the
routes those screens call (`require_any_permission` next to the core key),
because a screen whose data cannot load is not a screen the role can use.

The admission is the read only, and where a route serves records rather than
a register of the whole organization it is also the reach. `GET /items` and
the stock ledger are not opened by a module's read; `/items/archived` answers
a module's reader only under that module's `module_scope` and refuses an
unscoped ask, `/items/{id}` answers 404 for a record the module does not
claim, and the pool label sheet — downloaded, or sent to a printer through the
print queue — draws only labels assigned to the module's records and refuses
the free pool (`claimed_by_module` in `app/core/module_ownership.py` is what
"its own" means). The module's own routes that name one record keep to the
same records: the equipment register's per-asset routes answer 404 for a
product the register does not list, whoever asks. Creating a category,
changing a shelf, editing a record or purging an archive keeps the core write
key. The full list of the admissions is
`_NAMED_ALSO_READ_BY_A_MODULE_READ` in
`backend/tests/integration/test_every_route_asks_for_a_permission.py`, so a
new one is a change reviewed there rather than a quiet widening.

**Entry vector: not yet.** The admissions name the module reads explicitly
inside the Core API, so a module from outside this repository whose screens
read the location or category registers gets nothing without a Core edit, and
a module that claims records would need one on the two items reads. The
generic form is wanted — a module's read admitting its own `module_scope`, and
a declared register read for the reference lists — but not built; the gap is
tracked on the maintainers' board.

## A settings screen opens with the key its API asks for

The settings screens are governed by the granular permissions, not by a
general "is an administrator" check: a screen opens for whoever holds the key
its own API asks for to change what the screen shows, and the sidebar lists
exactly the screens that would open. The screen and the server therefore give
a custom role the same answer. For most of the group that key is
`admin:access`, which is what `get_current_admin_user` asks; the exceptions
are the AI connections (`org:settings:write`), the role catalogue
(`system:config:write`) and the API keys (`org:settings:write`, declared by the
module's settings section). A screen that names no key stays with
`admin:access`, so one added later is closed until somebody decides otherwise.
The decision lives in `frontend/src/components/settingsAccess.ts`. A screen
that stays shut says why in the same terms: one keyed to `admin:access` says it
is for administrators, one keyed to a narrower permission names that
permission, because a custom role holding `admin:access` is an administrator
and still does not open it.

The organization write (`PUT /organizations`, `admin:access`) merges the
settings keys it is sent, and two of them carry the AI purpose bindings, which
have their own door under `org:settings:write`. That write keeps the bindings
as stored, so each choice has one door and one key.

## Who hears a notice for the administrators

Every in-app notice addressed to the administrators
(`core_api.notifications.notify_org_admins_async`, and the approvals notice
about a stage nobody can decide) goes to the members who administer the
organization by authority, not by the role's name: the built-in
administrators, and any member whose custom role carries `admin:access` or
`system:config:write` — the second because, as above, it is administrator
access under another name. Accounts that are switched off are not told.

## What an assistant may hold

An assistant account (`User.is_assistant`) belongs to an AI agent or an
automation. It is given a level in `ASSISTANT_LEVELS` or a custom role, and its
effective permissions are what that carries **and**
`ASSISTANT_ALLOWED_PERMISSIONS` lists. Both constants live in
`backend/app/core/contracts/_system_dtos.py`.

- **A list of what is allowed.** A permission nobody has judged, including one
  a new or outside module declares, is refused to an assistant until it is
  added. There is no registration hook for it, on purpose: a module does not
  decide what a machine may be trusted with.
- **Applied twice.** Giving a level or role beyond the list is refused, and
  `resolve_permission_strings_async` cuts to the list, so a role widened after
  it was given does not widen the assistant.
- **Never an administrator.** A check constraint on `users` keeps the built-in
  level at `viewer` or `user` and the account off superuser.
- **Never an approver.** The approvals module refuses to name one in a stage and
  refuses its decision.

- **Never the one who changes stock.** Holding `items:write` or
  `warehouse:write`, an assistant still prepares only:
  `services/assistant_stock_guard.py` is asked by the writers every stock
  change ends in, so a new door refuses it without knowing about it. The guard
  reads the request (`audit_actor.assistant_is_acting`). The warehouse also
  asks who a step is recorded under, because scheduled work runs with no
  request around it. Nothing plugs into the guard, on purpose: a module that
  could let an assistant through would make the rule no rule.

## Where the pieces live

- `backend/app/api/roles.py` — the endpoints and their permission gates
- `backend/app/core/public_api/roles.py` — the cross-module surface
- `backend/app/services/permissions_service.py` — resolving a user's effective
  permission strings, and the organization's administrators
  (`administrators_async`)
