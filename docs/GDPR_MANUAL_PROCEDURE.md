# GDPR Manual Procedure (Data Subject Requests)

Status: **Manual procedure**.

**Who this is for.** Whoever runs an instance of Inventari: the operator, who
decides what is stored on it and for whom, and so is normally the *controller*
in GDPR terms. The procedure is yours to carry out; the project's maintainers
do not hold your instance's data.

**The public demo needs none of it.** A demo visitor signs in with one click to
a sandbox organization of their own. The account in it is generated
(`visitor-<random>@sandbox.example.com`, named "Demo Visitor"), nobody is asked
for an address, and the nightly rebuild deletes every organization, account and
file created there. The one thing the demo keeps is the network address in the
server logs, for seven days (see [DEMO.md](DEMO.md#logs)).

Accounts on a real instance come from an operator's approval of a
`RegistrationRequest`, from an invitation issued by an organization
administrator, or as the first account of an empty installation. There is no
open self-serve signup and no self-serve export or erasure of one person's
data, so every data subject request is handled by hand. This document is the manual procedure for
that.

> **When this procedure applies:** it covers deployments without a
> self-serve export/erasure flow. Export and erasure MUST be automated
> (self-service or admin one-click) before public signup is opened; until
> then the manual steps below are the equivalent handling.

## Where requests arrive

The public privacy page (`/privacy`, linked from the sign-in screen) tells
people to ask the operator for a copy or deletion and promises the answer
below. It names the operator from `OPERATOR_NAME` and `OPERATOR_CONTACT` in
`.env`; set both, or the page can only tell them to ask whoever gave them
access.

## SLA

Answer a data subject request without undue delay and at the latest within
**one month** of receiving it (GDPR Art. 12(3)). The month can be extended by
**two further months** when the request is complex or there are many of them,
but the requester must be told of the extension, and why, within the first
month. The privacy page promises **30 days**; hold yourself to that, since it
is the date your users have read. Target internal handling time: **7 days**.

## Personal data inventory

The first rows are what the application holds *per account*; erasure
(`anonymize_user_async`) rewrites only `users`, `registration_requests` and
`organization_invitations`, and deletes the account's `user_identities`. The
rows after them are records the organization writes about people — often people
who never had an account — and erasure touches none of them: see *Records the
organization owns*.

| Table | Personal data | Export | Erasure behaviour |
|---|---|---|---|
| `users` | `email`, `full_name`, `hashed_password`; `blocking_reason` — free text an operator may have written when blocking the account | yes | email, name and password anonymized in place by `anonymize_user_async`, `blocking_reason` cleared |
| `user_identities` | `issuer` and `subject` — which outside account signs in as this one | yes | deleted by `anonymize_user_async` |
| `registration_requests` | `email` (as the person typed it), `full_name` | yes | anonymized by `anonymize_user_async`, matched on the address without regard to case |
| `organization_invitations` | `invited_email` — the address the code was issued for; `created_by`, `used_by_user_id` are UUIDs | yes | `invited_email` anonymized by `anonymize_user_async`; UUIDs kept |
| `audit_log` | `user_id` (UUID); on member and invitation entries the address itself: `snapshot.name` when a member is created, changed or leaves, `snapshot.invited_email` when an invitation is issued, resent, revoked or accepted; on equipment hand-over entries the holder's name (`snapshot.before.assigned_to` / `snapshot.after.assigned_to`); on partner entries the partner's name and, when a field changed, its old and new value (`snapshot.before` / `snapshot.after`, e.g. `email`, `phone`, `contact_person`) | yes for entries by the person and entries naming the address (member and invitation entries); entries that name a holder or a partner only by name are found with the queries under *Records the organization owns* | **not rewritten by erasure**: the database refuses `UPDATE` and `DELETE` on it (`audit_log_immutable` trigger). Kept only on a legal ground, otherwise redacted by hand — see *Records that keep the address* |
| `email_jobs` | `to_email`, `subject`; `html_content` quotes the address in the delivered body | yes (`to_email`, `subject`, timestamps) | kept until the retention job deletes it, 120 days after it was queued by default; rows deleted earlier on request, see *Records that keep the address* |
| `item_history` | `user_id` (FK); on equipment `CHECKOUT` entries `changes.assigned_to`, the holder's name as typed at checkout | metadata (by `user_id`) | FK kept (audit value); the holder's name stays — see *Records the organization owns* |
| `stock_moves` | `created_by` (FK only) | no | FK kept |
| `items` / `item_attachments` | created/modified by user inside their org; no direct user PII columns | via org export | stays with the organization |
| `ai_usage_logs` | `user_id` (FK only) | metadata | FK kept |
| `notifications` | `user_id` (FK); `title` / `content` can quote a name — an overdue-equipment notice names the holder | no | FK kept; the text stays until the retention job deletes the notification, by default 90 days after it was created if read and a year if not |
| `partners` | `name`, `email`, `phone`, `contact_person`, `address` (JSON), `tax_id`, `notes` — of suppliers, customers and employees; a natural person when `type = 'EMPLOYEE'`, when `is_consumer` is set, or a sole trader | yes, by query under *Records the organization owns* | **not touched** — belongs to the organization |
| `equipment_assignments` | `assigned_to_name`, `assigned_to_email` — free text, so a person without an account can hold an asset; `checkout_notes`, `checkin_notes` | yes, by query | **not touched** — organization record, matched to a person by address |
| `audit_responses` (equipment attestation campaigns) | `assignee_name`, `assignee_email`, and from the person's answer on the public link `response_ip`, `response_user_agent`, `dispute_reason` | yes, by query | **not touched** — organization record |
| `audit_response_items` (one row per asset in an attestation answer) | `dispute_reason` — the holder's own words when they dispute one asset on the public link; the row has no address of its own and belongs to a person through its `audit_responses` row | yes, by query (through `response_id`) | **not touched** — organization record, scrubbed with its `audit_responses` row |
| `equipment_maintenance_logs` | `performed_by` — who did the maintenance, typed by hand, so it can be a technician or an employee without an account | yes, by query (by name) | **not touched** — organization record of the asset's maintenance |
| `organization_export_jobs` | `user_id` (FK only); the ZIP it stored holds every record of the organization, personal data included | no | FK kept; the job and the ZIP are deleted within a day |
| `organizations` | `name`, `address`, `tax_id` — the organization's own business details; a sole trader's identify a person | no | **not touched** — edited by the organization |
| Refresh/access tokens | JWT in HttpOnly cookie / memory | n/a | revoked by erasure (the token blacklist) |
| Technical logs — `LOG_DIR/app.log` (10 MB × 5 backups) and the container stdout | addresses and client IPs: failed-login and lockout lines write the account's address and the IP that tried it (`app.services.auth_service`), the mail lines write the recipient (`app.services.email_service`) | no | **kept** — erasure never writes a log file; see *Records that keep the address* |

## Export (right of access, Art. 15)

Run per user (replace `<USER_ID>` / `<EMAIL>`):

```sql
SELECT id, email, full_name, created_at, preferred_language, is_active,
       is_blocked, blocking_reason
FROM users WHERE id = '<USER_ID>';

SELECT issuer, subject, created_at
FROM user_identities WHERE user_id = '<USER_ID>';

SELECT id, email, full_name, created_at, accepted_at, is_rejected
FROM registration_requests WHERE lower(email) = lower('<EMAIL>');

SELECT id, action, changes, created_at
FROM item_history WHERE user_id = '<USER_ID>' ORDER BY created_at;

-- Entries by this user, and entries that name the address in their
-- snapshot — an invitation the person never acted on is journaled by
-- whoever sent it, so filtering on user_id alone would miss it.
SELECT id, action, target_type, target_id, snapshot, created_at
FROM audit_log
WHERE user_id = '<USER_ID>'
   OR lower(coalesce(snapshot->>'name', '')) = lower('<EMAIL>')
   OR lower(coalesce(snapshot->>'invited_email', '')) = lower('<EMAIL>')
ORDER BY created_at;

SELECT id, organization_id, invited_email, role, is_used, used_by_user_id,
       created_at, expires_at, revoked_at
FROM organization_invitations
WHERE lower(invited_email) = lower('<EMAIL>');

SELECT id, to_email, subject, status, created_at, sent_at
FROM email_jobs WHERE lower(to_email) = lower('<EMAIL>');

SELECT id, product_template_id, quantity, state, created_at
FROM stock_moves WHERE created_by = '<USER_ID>' ORDER BY created_at;

SELECT id, provider, model_name, created_at
FROM ai_usage_logs WHERE user_id = '<USER_ID>' ORDER BY created_at;
```

Organization-scoped content (items, documents, attachments) belongs to
the organization, not the individual; include it only when the requesting
user is the organization owner and asks for an org export. An administrator
takes that one themselves under **Settings → General → Copy of all data**. The
ZIP holds the personal data of everybody the organization records, so it is not
an answer to one person's request.

The organization's records that name the person by address or by name —
equipment holders, attestation answers, partner contacts — are not reached by
any query above, because they carry no user id. They are exported with the
queries under *Records the organization owns*.

## Erasure (right to be forgotten, Art. 17)

Erase the account with the management command, putting the user's id in
place of `<USER_ID>`:

```bash
docker compose -f docker-compose.prod.yml exec backend python manage.py user erase <USER_ID>
```

It shows the address and name of the account and asks before it changes
anything; `--yes` skips the question, for a run without a terminal
(`exec -T`). On a development stack the same command runs with
`docker compose exec backend uv run python manage.py user erase <USER_ID>`.

The command connects to the database and to the Redis the token blacklist
lives on — the dedicated `REDIS_CRITICAL_URL` instance when one is set,
`REDIS_URL` otherwise — then rewrites the account and revokes its sessions
in one transaction. When a step fails, for example because Redis cannot be
reached and production refuses to drop a revocation, it prints
`Nothing was erased` with the cause and exits 1, and the account is as it
was; fix the cause and run it again. An unknown id is reported the same
way.

Effects (verified by `backend/tests/integration/test_gdpr_erasure.py`):

- `users`: email → `deleted-<uuid>@anonymized.invalid`, `full_name` →
  `Deleted User`, password hash removed, `blocking_reason` cleared,
  `is_active = false` (all JWT and API-key auth rejected immediately). When no other active person is left in the
  organization, its assistant accounts are switched off too.
- `user_identities`: the account's rows deleted, so no outside sign-in reaches it.
- `registration_requests`: every request for the address, in whatever case
  it was typed, anonymized, invite token cleared.
- `organization_invitations`: every invitation issued for that address has
  `invited_email` set to the same `…@anonymized.invalid` address. The code
  keeps its binding to an address — now one no account can hold, so it opens
  for nobody — rather than being cleared into a bearer link.
  `created_by` / `used_by_user_id` are UUIDs and stay.
- `item_history` / `audit_log` / `stock_moves`: rows preserved with the
  FK to the anonymized user, so the organization's history keeps its
  references. The user's UUID is **pseudonymised, not anonymous**: it is
  still personal data for as long as anything can tie it back to the
  person (GDPR Art. 4(5), Recital 26), and the journal entries that keep
  the address do exactly that — see the next section.
- Outstanding tokens revoked via the token blacklist.

What the command does **not** touch, on purpose (*Records the organization
owns*): the organization's records about the person (`equipment_assignments`,
`audit_responses`, `partners`, the holder's name in `item_history` and
`notifications`), the journal and the logs. The next two sections cover
what an operator does about each.

## Records that keep the address, and what to do with them

Erasure rewrites what can be rewritten. Three kinds of record still hold
the address afterwards, and each has an explicit handling. None of them is
handled by pretending the address is no longer there.

### Journal entries (`audit_log`) — kept only on a legal ground

A journal entry about a member or an invitation carries the address as its
name: `snapshot.name` when a member was created, changed or left, and
`snapshot.invited_email` when an invitation was issued, resent, revoked or
accepted. The journal is the organization's record of who did what, and the
database refuses `UPDATE` and `DELETE` on it (`audit_log_immutable`
trigger), so neither the application nor anyone using it can change that
record after the fact. That is why erasure leaves the entries as they were
written: `backend/tests/integration/test_audit_log_is_immutable.py` holds
the refusal, and `backend/tests/integration/test_gdpr_erasure.py` pins that
erasure leaves the entries alone while scrubbing the invitation row beside
them.

The trigger explains what erasure does; it is not a reason the address may
stay. A technical safeguard is not a ground the GDPR recognises for keeping
data a person has asked to have erased, so whether these entries stay is the
controller's decision, made for each request:

- **Kept**, where the controller has a ground the GDPR recognises against
  erasure, and can show it:
  - a purpose Art. 17(3) exempts from erasure — for a journal, usually a
    legal obligation to keep the record (point (b)) or the establishment,
    exercise or defence of legal claims (point (e));
  - or, for a journal kept on the organization's legitimate interest
    (Art. 6(1)(f)), that the entries are still needed for it
    (Art. 17(1)(a)) and, when the person objects, compelling legitimate
    grounds that override their interests (Art. 17(1)(c), Art. 21(1)).

  Write the ground down with the request (*Record keeping*), and tell the
  requester which entries stay and why, and that they may lodge a complaint
  with a supervisory authority or seek a judicial remedy (Art. 12(4)).
- **Redacted**, where no such ground holds. The trigger guards the journal
  against the application, not against the owner of the database, who can
  lift it for one transaction. Run this as the database superuser — `psql`
  in the database container,
  `docker compose -f docker-compose.prod.yml exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`
  — with `<EMAIL>` the person's address and `<ERASED_EMAIL>` the account's
  address after erasure (`SELECT email FROM users WHERE id = '<USER_ID>'`,
  of the form `deleted-<id>@anonymized.invalid`), so the entries go on
  naming the same closed account:

  ```sql
  BEGIN;
  ALTER TABLE audit_log DISABLE TRIGGER audit_log_immutable;

  UPDATE audit_log
  SET snapshot = jsonb_set(snapshot::jsonb, '{name}', to_jsonb('<ERASED_EMAIL>'::text))::json
  WHERE lower(snapshot->>'name') = lower('<EMAIL>');

  UPDATE audit_log
  SET snapshot = jsonb_set(snapshot::jsonb, '{invited_email}', to_jsonb('<ERASED_EMAIL>'::text))::json
  WHERE lower(snapshot->>'invited_email') = lower('<EMAIL>');

  ALTER TABLE audit_log ENABLE TRIGGER audit_log_immutable;
  COMMIT;
  ```

  The trigger is off only inside that transaction: `ALTER TABLE` holds a
  lock that keeps every other writer out of the journal until `COMMIT`, and
  a statement that fails rolls the whole transaction back, the trigger's
  state included. On an instance with several organizations the decision is
  each organization's; add `AND organization_id = '<ORG_ID>'` to both
  updates to redact one organization's entries only. Record the redaction
  with the request: the journal itself no longer shows that it was changed.

### Delivered mail (`email_jobs`) — kept for a while, deletable

The queue keeps the mail it delivered for `EMAIL_JOB_RETENTION_DAYS` (120 by
default): `to_email`, `subject` and `html_content`, whose body quotes the
address. An attachment is dropped as soon as the mail has been sent. The row is
a copy of a message that has already left the system, not an audit record; what
reads it is the list of invitations, for how their mail ended, and the list of
mail that never arrived. When the request asks for it sooner:

```sql
DELETE FROM email_jobs WHERE lower(to_email) = lower('<EMAIL>');
```

### Technical logs — kept, scrubbed or left to rotation

`LOG_DIR/app.log` (10 MB, five backups — `app.core.logging`) and the
container stdout behind `docker compose logs backend` carry addresses and
client IPs: failed-login and lockout lines write the account's address and
the IP that tried it, the mail lines write the recipient. Erasure never
writes a log file.

On a production install the container stdout is not a Docker file that dies
with the container: it is the host journal, kept for `LOG_RETENTION_DAYS`
(30 days by default — DEPLOYMENT.md, "Keeping the server's logs"), and the
daily encrypted copy of that journal is offsite. Where the offsite bucket uses
Object Lock in Compliance mode (21 days in the documented bucket), neither
this server nor its operator can delete the bytes before that lock ends; the
visible copy goes with the local file at 30 days, and the bucket's lifecycle
rule removes the locked version the day after. Answer a request that asks for
a copy sooner with what is kept, for how long, and why, rather than with a
deletion nobody can perform.

**Handling:** before answering the request, remove the application's own file
(`rm -f "$LOG_DIR"/app.log*`) and restart the backend, so a fresh file is
opened — the process keeps writing to the file it has open, and the five
rotation backups hold the old lines until they go too. The journal cannot drop
one person's lines: `journalctl --rotate` followed by
`journalctl --vacuum-time=1s` removes every entry it holds, which is the whole
installation's record rather than one subject's. Security logs are normally
kept on the legal ground of a legitimate interest, so say in the answer what
is kept, for how long, and why, instead of deleting the record of an incident.

## Records the organization owns, and what to do with them

The equipment module lets an organization hand an asset to a person it has no
account for: `equipment_assignments.assigned_to_name` and `assigned_to_email`
are free text (`my_assets` matches a signed-in user to their assets by that
address). An attestation campaign sends each holder a link and keeps their name,
address, and — from the answer on the public page — IP address and browser
string in `audit_responses`; what the holder wrote about one asset they
dispute is in `audit_response_items.dispute_reason`. A maintenance entry
names who did the work in `equipment_maintenance_logs.performed_by`, typed
by hand. A partner (`partners`) can be a customer who is a
private person, an employee, or a supplier's named contact. These are the
organization's records, written by its members, and the application neither
exports nor scrubs them on request. The operator does it, in agreement with the
organization that owns them. On an instance with several organizations add
`AND organization_id = '<ORG_ID>'` to every query, so one organization's
records are not read or changed for another.

**Erasure leaves them on purpose.** `manage.py user erase` rewrites the account
and what belongs to it — the account itself, its registration requests and the
invitations issued for its address — and stops there. It does not scrub the
holder of an asset, an attestation answer (its IP address and browser string
included) or an employee or contact card, even when they carry the same
address. Those rows are what the organization knows about who holds its
property: an automatic scrub would erase the custody history of an asset the
person may still hold, and could not tell whether the organization has a reason
to keep it. Whether they stay is decided for each request, with the
organization, by the steps below; the privacy page tells the person that these
records are not rewritten by the deletion itself and that they can ask for them.

**Export** — match on the address, and on the name where a holder was typed in
without one (replace `<EMAIL>` and `<FULL NAME>`):

```sql
SELECT id, item_id, assigned_to_name, assigned_to_email, checked_out_at,
       expected_return_at, checked_in_at, checkout_notes, checkin_notes
FROM equipment_assignments
WHERE lower(assigned_to_email) = lower('<EMAIL>')
   OR lower(assigned_to_name) = lower('<FULL NAME>');

SELECT id, campaign_id, assignee_name, assignee_email, status, responded_at,
       dispute_reason, response_ip, response_user_agent, created_at
FROM audit_responses
WHERE lower(assignee_email) = lower('<EMAIL>')
   OR lower(assignee_name) = lower('<FULL NAME>');

-- The holder's words about each asset they disputed
SELECT i.id, i.response_id, i.item_name, i.serial_number, i.status,
       i.dispute_type, i.dispute_reason, i.responded_at
FROM audit_response_items i
JOIN audit_responses r ON r.id = i.response_id
WHERE lower(r.assignee_email) = lower('<EMAIL>')
   OR lower(r.assignee_name) = lower('<FULL NAME>');

-- Maintenance a named person carried out
SELECT id, item_id, maintenance_type, title, performed_at, performed_by
FROM equipment_maintenance_logs
WHERE lower(performed_by) = lower('<FULL NAME>');

SELECT id, name, type, is_consumer, email, phone, contact_person, address,
       tax_id, notes, created_at
FROM partners
WHERE lower(email) = lower('<EMAIL>')
   OR lower(name) = lower('<FULL NAME>')
   OR lower(contact_person) = lower('<FULL NAME>');

-- Hand-overs and journal entries that name the holder
SELECT id, item_id, action, changes, created_at
FROM item_history
WHERE action = 'CHECKOUT' AND lower(changes->>'assigned_to') = lower('<FULL NAME>');

SELECT id, action, target_type, target_id, snapshot, created_at
FROM audit_log
WHERE target_type IN ('equipment_assignment', 'partner')
  AND (lower(coalesce(snapshot->'before'->>'assigned_to', '')) = lower('<FULL NAME>')
    OR lower(coalesce(snapshot->'after'->>'assigned_to', '')) = lower('<FULL NAME>')
    OR lower(coalesce(snapshot->>'name', '')) = lower('<FULL NAME>'));
```

**Erasure** — decide with the organization what it must keep. An asset's
custody history is a record it may have a reason to retain; the contact data of
a person who asks to be forgotten usually is not. Where the request stands, a
scrub that keeps the rows and drops the identity, run after any asset still
held by the person has been checked in:

```sql
UPDATE equipment_assignments
SET assigned_to_name = 'Deleted holder', assigned_to_email = NULL,
    checkout_notes = NULL, checkin_notes = NULL
WHERE lower(assigned_to_email) = lower('<EMAIL>');

-- Before the next statement: it matches rows through audit_responses.
UPDATE audit_response_items
SET dispute_reason = NULL
WHERE response_id IN (
    SELECT id FROM audit_responses WHERE lower(assignee_email) = lower('<EMAIL>')
);

UPDATE audit_responses
SET assignee_name = 'Deleted holder', assignee_email = 'deleted@anonymized.invalid',
    response_ip = NULL, response_user_agent = NULL, dispute_reason = NULL,
    token_expires_at = now()
WHERE lower(assignee_email) = lower('<EMAIL>');
```

`token_expires_at = now()` closes the link the person was mailed. The item
update runs first because it finds its rows through the address the
`audit_responses` update replaces. A maintenance entry that names the person
is the organization's record of who serviced an asset: where it must go,
`UPDATE equipment_maintenance_logs SET performed_by = 'Deleted person' WHERE
lower(performed_by) = lower('<FULL NAME>')`, after checking each hit is the
same person. A `partners`
row is edited or deleted in the application itself, not by SQL. The holder's
name in `item_history` and `notifications` is history of what happened and
stays unless you decide otherwise. The journal entries found above follow the
journal's rule (*Journal entries*, above): kept on a legal ground, otherwise
redacted the same way, setting the key the query matched
(`'{before,assigned_to}'`, `'{after,assigned_to}'` or `'{name}'`) to the
placeholder the scrub above uses, `'Deleted holder'`. Say which of these stay
in the answer to the requester. Records that name the person only by name,
never by address, are found only by the name queries above; confirm each hit
is the same person before changing it.

## Record keeping

Log every handled request (date, type, user UUID, handler, completion
date, and for each record kept, the ground it was kept on) in the internal
admin log. Do NOT store the requester's email in that log after erasure is
complete.
