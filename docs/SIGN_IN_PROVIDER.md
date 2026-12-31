# Signing in through a provider

People can sign in to Inventari with the account they already have at Google,
Microsoft Entra ID, Keycloak, authentik or another provider that speaks OpenID
Connect. One provider serves the whole installation, beside passwords or instead
of them. LDAP, SAML, copying people from a directory and mapping its groups to
roles are not supported.

## Setting it up

Only the administrator of the installation (the account the installer or
`create-admin` made first) sees **Settings → Sign-in**.

1. Open **Settings → Sign-in** and copy the redirect address. It is built from
   `FRONTEND_URL` and ends with `/api/v1/auth/provider/callback`. If it does not
   begin with the address people open Inventari at, correct `FRONTEND_URL`
   first.
2. Register Inventari at the provider as a web application with that address, as
   described below for each provider. You get an issuer address, a client ID and
   a client secret.
3. Enter them, press **Test connection**, turn on **Show its button on the
   sign-in screen** and save. The secret is stored encrypted.
4. Press **Try it** on the same page. You sign in through the provider and come
   back to the settings.

The backend asks the provider directly, so the provider's address has to be
reachable from the server, with a certificate a public authority signed. A
provider with a certificate of your own authority is not supported. Plain
`http://` is accepted only for an address on your own network; the client secret
then travels unencrypted there.

### Google

1. In the [Google Cloud console](https://console.cloud.google.com/), open
   **Google Auth Platform** and fill in the consent screen. Choose **Internal**
   if everybody has an account in your Google Workspace.
2. Under **Clients**, create a client of the type **Web application** and add
   the redirect address to **Authorized redirect URIs**.
3. In Inventari the issuer address is `https://accounts.google.com`.

Google answers for an email address only when it ends in `@gmail.com` or
belongs to a Google Workspace. A personal Google account can also be made on a
company address: Google checked that address once, and the mailbox may belong to
somebody else by now. Inventari therefore treats any other address as
unverified and refuses it the first time. Such a person signs in with a
password; if invited, they create their account with a password through the
invitation link. So leave passwords on while anybody has only such a Google
account. Somebody already connected keeps signing in, because Inventari
remembers their Google account itself.

A Google Workspace is told apart by its domain, not by the ending of the email
address: a personal Google account never counts as belonging to a domain you
let in.

### Microsoft Entra ID

1. In the [Entra admin center](https://entra.microsoft.com/), register an
   application for **Accounts in this organizational directory only**, with a
   redirect URI of the type **Web**.
2. Under **Certificates & secrets**, create a client secret and copy its value,
   not its ID. It expires: note the date and enter it in Inventari under
   **Secret expires on**.
3. Microsoft does not say by itself whether an email address is verified, and
   Inventari refuses an unverified one. Under **Token configuration**, add the
   optional claim `email` for the ID token. Then open **Manifest** and add
   `xms_edov` beside it:

   ```json
   "optionalClaims": {
     "idToken": [
       { "name": "email", "essential": false },
       { "name": "xms_edov", "essential": false }
     ]
   }
   ```

4. The issuer address is
   `https://login.microsoftonline.com/<tenant ID>/v2.0`. The addresses with
   `common` or `organizations` in place of the tenant ID are refused.

`xms_edov` is true only for an address on a domain your directory has verified.

### Keycloak

1. In your realm, create a client of the type **OpenID Connect** and turn on
   **Client authentication** and **Standard flow**.
2. Add the redirect address to **Valid redirect URIs**. The secret is on the
   **Credentials** tab.
3. The issuer address is `https://<host>/realms/<realm>`.

A person can sign in only if **Email verified** is on in their Keycloak account.

### authentik

1. Create an application with an **OAuth2/OpenID** provider of the type
   **Confidential**, with the redirect address in **Redirect URIs** and a signing
   key chosen. Without a signing key the test refuses the provider.
2. authentik reports every email address as unverified unless told otherwise.
   Under **Customization → Property Mappings**, create a scope mapping with the
   scope name `email`:

   ```python
   return {"email": request.user.email, "email_verified": True}
   ```

   In the provider's advanced settings, select it in place of the default
   `email` scope. Do this only where people cannot type an email address of
   their own choosing into their authentik account: whoever has an address there
   signs in as the member with that address.
3. The issuer address is `https://<host>/application/o/<application slug>/`, with
   the slash at the end.

## When the secret expires

A client secret may have an end date; at Microsoft it always has one. Inventari
cannot read it from the provider, so enter it under **Secret expires on** in
**Settings → Sign-in**. The administrators of the installation then get a
notification 14 days before that day and another on the day. It comes while the
provider's button is shown on the sign-in screen.

Saving a new secret takes the old date away, so enter the new one with it.

## Who gets in

- **A member** is recognized by their email address the first time. From then on
  Inventari remembers their account at the provider, so either address may
  change.
- **An invited person** joins the organization that invited them, with the role
  in the invitation and without choosing a password.
- **Anybody else** is refused. To let in a whole company, turn on **Create
  accounts for people nobody invited** and name its email domains. They join the
  organization shown there, as a member or a viewer. The person limit of a plan
  still applies.
- **Somebody removed from an organization** comes back only by a new invitation.

An address the provider does not call verified is never used to find an account.

## Shared computers and tablets

**Sign out** ends the session in Inventari, not the one at the provider. The next
press of the provider's button in that browser therefore has the provider ask
who is signing in:

- **Google and Microsoft** show their list of accounts. An account still signed
  in there can be picked without a password, so on a shared computer sign out of
  Google or Microsoft too.
- **Keycloak** shows the previous name and asks for its password. Somebody else
  presses the round arrows beside the name.
- **authentik** asks for the name and password again.
- **Another provider** is asked for a new sign-in (`prompt=login`). If it
  ignores that and lets you straight back in, sign out at the provider too.

This follows **Sign out**, in that browser. A session that merely ran out asks
for nothing new, and neither does a browser whose cookies were cleared.

## Blocking somebody

The provider is asked about a person when they sign in. A sign-in through it
therefore lasts 7 days, however much Inventari is used. Then Inventari takes the
person to the provider again and back to the page they were on; somebody still
signed in there types nothing. While a long form holds something unsaved,
Inventari stays on the page and offers the sign-in in a new tab; after it, the
form can be saved. A short form, or a change just being saved, is lost on the
way, and Inventari says so on return.

So **somebody blocked at the provider loses access here within 7 days**. While
passwords are allowed, they can still get in with a password of their own. **To
shut somebody out at once, block them in Inventari**, which ends their sessions
and stops their API keys. Blocking them at the provider stops no API key.

## Turning passwords off

Passwords keep working until you turn off **Allow signing in with a password**.
That is possible only after you have signed in through the provider yourself.
Password reset, registering with a password and requests for access are then
refused as well.

Changing the issuer, the client ID or the secret, or hiding the provider's
button, turns passwords back on until you have signed in through the provider
again. A new issuer or client ID also makes Inventari recognize everybody by
their email address once more.

While passwords are off, a session opened with a password lasts 7 days from its
sign-in too. Turning them off therefore ends, within half an hour, every password
session older than that, and every session that an earlier version of Inventari
opened without noting when.

## When a sign-in is refused

With Microsoft, these are the refusals to expect. The backend's log names the
reason of each, without the person's address.

| What the person reads | Cause | What to do |
| --- | --- | --- |
| "Signing in through this provider is not finished being set up here…" After **Try it** you read instead: "The application registered at Microsoft does not send the xms_edov claim…" | The token has an address but no `xms_edov`. | Add the claim, as step 3 of [Microsoft Entra ID](#microsoft-entra-id) says. Nobody new can be connected until then. |
| "Your account at the sign-in provider has no email address…" | The person's account in the directory has no address, or step 3 did not add the `email` claim. | Give the account an email address in Entra. If it has one, check the claim. |
| "Your email address is not on a domain that your organization's directory has verified…" | `xms_edov` is false, as for a guest from another organization. | Verify the domain in Entra if it is yours. Otherwise the person signs in with a password. |
| "The sign-in provider's answer could not be accepted…" | Among other causes, the client secret has expired. **Test connection** then says that the provider does not accept the client ID and secret. | Create a new secret, enter it with its date and save. If passwords are off, [turn them on from the server](#when-nobody-can-sign-in) first. |

## When nobody can sign in

If the provider is down, the secret has expired or somebody locked themselves
out, turn passwords back on from the server:

```bash
docker compose -f docker-compose.prod.yml exec backend \
  python manage.py user allow-passwords
```

It changes no password. An administrator who has none, or has forgotten it, sets
one with `create-admin`
([Locked out](../DEPLOYMENT.md#locked-out-the-administrator-forgot-the-password)).

If a person's account at the provider was deleted and made again, Inventari
refuses the new one, because it is a different account with a known address.
After checking who it is, let them connect again:

```bash
docker compose -f docker-compose.prod.yml exec backend \
  python manage.py user disconnect-sign-in --email person@example.com
```

## What is checked

Inventari uses the authorization code flow with PKCE (S256). Every sign-in
carries a state and a nonce of its own, kept in a signed cookie for ten minutes
in the browser that started it. The ID token has to be signed with a key the
provider publishes, by an asymmetric algorithm, and name the configured issuer,
this client as its audience, a time that has not passed and that nonce.
