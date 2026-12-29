# Module Certification

A certified module is one whose exact version was checked against this list and
signed with an Inventari key. The list is the same for the maintainers' own
modules and for anybody else's.

Certified does not mean "made by Inventari", and it does not mean "contained":
a certified module still runs inside the server process with full access to the
database and the files
([ADR-019](adr/ADR-019-modules-are-certified-not-sandboxed.md)). It covers the
one version that was signed, not the next one, and an installation checks the
signature when it installs or upgrades the module, not afterwards.

## The checklist

A review names the commit of the module and the released version of Inventari it
was made against. Commands run in a development checkout of that release, with
the package in `modules-workspace/<name>`; `manage` stands for
`docker compose exec backend uv run python manage.py`.

| # | What must hold | How it is checked |
|---|---|---|
| 1 | **Imports and capabilities.** The module stays inside the public module interfaces, and its README says why it needs each capability it declares. | `manage module validate --base-path /modules-workspace --module <name>` passes. The reviewer reads the reason for each capability beside the code that uses it. |
| 2 | **No other organization's data.** No endpoint, page, job or event handler reads or changes data of another organization. This includes pages that open without an account. | The package's tests ask for one organization's records as another and get nothing, for every endpoint. For a public page they also try a wrong token and a switched-off module. The reviewer reads every query, since the [automatic filter](../MODULES_GUIDE.md#how-far-the-automatic-tenant-filter-reaches) does not reach all of them. |
| 3 | **Tests against a named release.** The README names the Inventari release the tests pass on, and `inventari_min_version` is no higher than that. | The loop in [Running a community package's tests](MODULE_TESTING_GUIDE.md#running-a-community-packages-tests), on a checkout of that release's tag. |
| 4 | **Migrations and upgrade.** The tables are created on an empty database, and the previous version upgrades with its data kept. | `manage module install`, restart, `manage db doctor`. Then the same from the previous version with records in it: `manage module upgrade`, restart, `manage db doctor`, and the records are still there. A first version has no upgrade to check. |
| 5 | **Uninstall.** The README says what stays behind and how to remove it. | `manage module uninstall <name>` prints what it leaves; compare it with the README. Install again, then `--drop-data`: the module's tables are gone and the application starts. |
| 6 | **Personal data.** The README lists what the module keeps about people, for how long, and how it is erased, or says that it keeps none. Secrets are encrypted and left out of the data copy. | The reviewer compares the list with the module's models and its [`get_secret_columns()`](../MODULES_GUIDE.md#the-organizations-copy-of-its-data), and with what it sends to other services. |
| 7 | **Licence.** `module.yaml` names the licence, the package carries its text, and code taken from others is listed with its own. | The reviewer reads both. The [module licensing terms](../MODULE_LICENSING.md) allow any licence, a proprietary one included. |

## Signing

When every point holds, a maintainer signs that commit. The private key is kept
outside every repository and every installation. The command asks for it, keeps
it in memory (`/dev/shm`) while it signs and removes it at the end, also when the
signing fails. It signs in a container of its own, without a network, that sees
only the package and the key:

```bash
( umask 077; trap 'rm -f /dev/shm/inventari.key' EXIT; trap 'exit 1' INT TERM; printf 'Private key: '; read -rs k && printf %s "$k" > /dev/shm/inventari.key && docker run --rm --pull always --network none --user "$(id -u):$(id -g)" -e DEBUG=true -v /dev/shm/inventari.key:/key:ro -v "$PWD":/module --entrypoint python ghcr.io/inventarilabs/inventari-backend:latest manage.py module sign /module --key /key --key-id inventari-1 )
```

It is one line for bash or zsh on Linux; paste the key when it asks, nothing is
shown, and press Enter. A key that is not the private half of `inventari-1` is
refused and nothing is signed.

Run it in the package's directory, then commit the `module.sig` it wrote and tag
that commit. The signature covers `module.yaml` and the files that install; the
README, the licence text and the tests are outside it, which is why the review
names a commit. Any later change to a covered file needs a new check and a new
signature. The key ids and public keys are in
[`shipped_module_keys.py`](../backend/app/core/shipped_module_keys.py).

## What an installation shows

- **Certified by Inventari**: the installer, `module list` and the card under
  **Settings → Modules** say so only when the signature was made with a key that
  Inventari ships. It needs no setting.
- **Signed by** and a key id: the signature was made with a key the operator
  listed in `MODULE_SIGNING_PUBLIC_KEYS`. It says who signed, not that anybody
  checked the module.
- What a package says about itself changes neither.

## When a key is withdrawn

A key that is lost or stolen is marked withdrawn in the next release of
Inventari, which can ship its replacement at the same time. After updating to
that release:

- A package signed with the withdrawn key is refused on install and on upgrade.
  No switch accepts it, and listing the key in `MODULE_SIGNING_PUBLIC_KEYS` does
  not bring it back.
- A module already installed keeps running with its data. `module list` and its
  card name the withdrawn key instead of saying certified.
- To have it certified again, install a release of the module signed with a
  current key through `module upgrade`. If the version number did not change,
  add `--force`.

An installation that has not updated still trusts the withdrawn key and does not
know the new one, so update Inventari first.
