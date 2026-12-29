"""Package signing and verification for community module installs.

Certification (ADR-019): the author signs a digest of the package with an Ed25519
key and the installer checks it against keys the deployment trusts.

- The digest covers module.yaml and every file of the declared components, in a
  stable order; ``module.sig`` is outside it.
- The signed payload binds the digest to the module's name and version, so a
  signature cannot be replayed on another package.
- The file walk, digest framing and payload text together are format 1, named in
  ``module.sig`` and the payload's first line. Changing any is a new format, and
  the verifier keeps reading format 1 for signatures already in the field.
- Trusted keys are the Inventari keys the release ships
  (``app.core.shipped_module_keys``) and the operator's own, listed in
  ``MODULE_SIGNING_PUBLIC_KEYS``: comma or newline separated
  ``key_id=<base64 public key>``. An entry without an id, or one that names a
  shipped key's id or its bytes, is skipped with a warning.

Verification never mutates anything; the installer decides what follows.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from app.config import settings
from app.core import shipped_module_keys
from app.core.logging import get_logger
from app.core.operator_error import OperatorError
from app.core.shipped_module_keys import shipped_key

if TYPE_CHECKING:
    from ._module_meta import ModuleYaml

logger = get_logger(__name__)

SIGNATURE_FILE = 'module.sig'
SUPPORTED_ALGORITHM = 'ed25519'
# The format ``sign_module`` writes. A later one is added beside format 1, never
# replacing it: ``verify_module_signature`` picks the payload by number, and format
# 1 keeps its own walk even if the installer's copy changes.
SIGNATURE_FORMAT = 1

# Executable by the runtime but unreadable to the safety scan (sourceless bytecode,
# native extensions, raw libraries). Legitimate modules ship .py source only.
UNREADABLE_EXECUTABLE_SUFFIXES = frozenset(
    {'.pyc', '.pyo', '.so', '.pyd', '.dll', '.dylib'}
)


@dataclass(frozen=True)
class SignatureVerification:
    """``outcome`` is 'verified', 'unsigned' (no signature file at all) or 'invalid'.

    The installer may accept an *unsigned* package behind an explicit
    switch — nobody vouched for it, and the operator takes that risk
    knowingly. An *invalid* result (tampered content, untrusted key,
    unreadable signature) is evidence of a problem, not the absence of
    one, and no switch accepts it.

    ``signer_problem`` marks the invalid outcomes where nothing is wrong
    with the content: this installation does not list the signer's key
    ('unknown', which the operator fixes by adding it), or Inventari
    withdrew the key ('withdrawn', which only a new signature fixes).

    ``signature_certified`` says the key that verified is one the release ships.
    """

    ok: bool
    key_id: str | None = None
    reason: str | None = None
    outcome: str = 'invalid'
    signer_problem: Literal['unknown', 'withdrawn'] | None = None
    signature_certified: bool = False


def packaged_files(source_dir: Path, meta: ModuleYaml) -> list[Path]:
    """The exact file set a package consists of, in stable order.

    One walk for both the digest and the installer's copy, so what was signed is
    what gets installed. It refuses symlinks and executables the safety scan cannot
    read (bytecode, native binaries), skips ``__pycache__`` and drops every
    ``tests/`` directory on both halves: vitest would collect a frontend test from
    the whole tree and run it in node. ``module.yaml`` is hashed but not installed;
    its identity fields reach ``manifest.json`` through the metadata merge.
    """
    return package_walk(source_dir, meta)[0]


def package_walk(source_dir: Path, meta: ModuleYaml) -> tuple[list[Path], list[Path]]:
    """``(shipped, dropped)`` — the package, and what the walk left out.

    The second list lets the installer say what it dropped: a fixture or vendored
    library in a ``tests`` directory would otherwise go missing silently.
    """
    files: list[Path] = [source_dir / 'module.yaml']
    dropped: list[Path] = []
    for component in ('backend', 'frontend'):
        if not meta['components'].get(component, True):
            continue
        root = source_dir / component
        if not root.exists():
            continue
        for path in sorted(root.rglob('*')):
            rel = path.relative_to(source_dir)
            if path.is_symlink():
                raise OperatorError(
                    f'package contains a symlink ({rel.as_posix()}) — '
                    'symlinks cannot be signed or shipped'
                )
            if not path.is_file() or '__pycache__' in rel.parts:
                continue
            if 'tests' in path.relative_to(root).parts:
                dropped.append(path)
                continue
            if path.suffix.lower() in UNREADABLE_EXECUTABLE_SUFFIXES:
                raise OperatorError(
                    'package contains executable code the safety scanner '
                    f'cannot read ({rel.as_posix()}) — bytecode and native '
                    'binaries cannot be signed or shipped'
                )
            files.append(path)
    return files, dropped


def module_tree_digest(source_dir: Path, meta: ModuleYaml) -> str:
    """sha256 over module.yaml and every declared component file (format 1).

    In ``package_walk`` order, each as the UTF-8 POSIX relative path, a NUL byte,
    the length as 8 bytes big-endian, the bytes and a NUL byte, so the digest
    cannot be rearranged without changing.
    """
    hasher = hashlib.sha256()
    files = packaged_files(source_dir, meta)
    for path in files:
        rel = path.relative_to(source_dir).as_posix()
        data = path.read_bytes()
        hasher.update(rel.encode('utf-8'))
        hasher.update(b'\0')
        hasher.update(len(data).to_bytes(8, 'big'))
        hasher.update(data)
        hasher.update(b'\0')
    return hasher.hexdigest()


def signed_payload(meta: ModuleYaml, digest: str) -> bytes:
    """Bind the content digest to this module's identity (format 1)."""
    return (
        'inventari-community-module/1\n'
        f'name: {meta["name"]}\n'
        f'version: {meta["version"]}\n'
        f'sha256: {digest}\n'
    ).encode()


def load_private_key(path: Path) -> Ed25519PrivateKey:
    """Read a base64 raw Ed25519 private key from *path*."""
    raw = base64.b64decode(path.read_text().strip())
    return Ed25519PrivateKey.from_private_bytes(raw)


def sign_module(
    source_dir: Path, meta: ModuleYaml, private_key_path: Path, key_id: str
) -> Path:
    """Sign the package in place and return the signature file path.

    Under a shipped key's id, any other private key is refused: every installer
    would refuse what it signs.
    """
    private_key = load_private_key(private_key_path)
    shipped = shipped_key(key_id)
    if shipped is not None and shipped.withdrawn:
        raise OperatorError(f'the Inventari key {key_id!r} is withdrawn')
    if (
        shipped is not None
        and shipped.raw != private_key.public_key().public_bytes_raw()
    ):
        raise OperatorError(
            f'{private_key_path} is not the private half of the Inventari key {key_id!r}'
        )
    digest = module_tree_digest(source_dir, meta)
    signature = private_key.sign(signed_payload(meta, digest))
    sig_path = source_dir / SIGNATURE_FILE
    sig_path.write_text(
        json.dumps(
            {
                'format': SIGNATURE_FORMAT,
                'algorithm': SUPPORTED_ALGORITHM,
                'key_id': key_id,
                'signature': base64.b64encode(signature).decode('ascii'),
            },
            indent=2,
        )
        + '\n',
        encoding='utf-8',
    )
    return sig_path


def _shipped_key_clash(key_id: str, public_key: bytes) -> str | None:
    """Why an operator's entry may not stand beside the shipped keys, or ``None``.

    The bytes are compared too: the key id in ``module.sig`` is not signed, so a
    withdrawn key listed under another name would be trusted again.
    """
    if shipped_key(key_id) is not None:
        return 'this id belongs to an Inventari key, which the setting cannot replace'
    for key in shipped_module_keys.SHIPPED_KEYS:
        if key.raw == public_key:
            state = 'withdrawn' if key.withdrawn else 'already trusted'
            return f'this is the Inventari key {key.key_id!r}, {state}'
    return None


def _trusted_keys() -> dict[str, Ed25519PublicKey]:
    """The keys this deployment trusts, by id: the shipped ones and the operator's."""
    keys = {
        key.key_id: Ed25519PublicKey.from_public_bytes(key.raw)
        for key in shipped_module_keys.SHIPPED_KEYS
        if not key.withdrawn
    }
    raw = (settings.MODULE_SIGNING_PUBLIC_KEYS or '').strip()
    for entry in re.split(r'[,\n]+', raw):
        entry = entry.strip()
        if not entry:
            continue
        key_id, _, b64 = (part.strip() for part in entry.partition('='))
        if not key_id or not b64:
            # No id, no trust: a signature names its key. A bare base64 key also
            # lands here (its '=' padding splits it), hence this wording.
            logger.warning(
                '[module-signing] a MODULE_SIGNING_PUBLIC_KEYS entry has no key '
                'id — list it as <key_id>=<base64 public key>, with the id the '
                'publisher signs under; skipped'
            )
            continue
        try:
            public_key = Ed25519PublicKey.from_public_bytes(base64.b64decode(b64))
        except (binascii.Error, ValueError) as exc:
            logger.warning(
                '[module-signing] trusted key %r is not valid base64 (%s) — skipped',
                key_id,
                exc,
            )
            continue
        clash = _shipped_key_clash(key_id, public_key.public_bytes_raw())
        if clash is not None:
            logger.warning(
                '[module-signing] the MODULE_SIGNING_PUBLIC_KEYS entry %r is '
                'refused: %s; remove the entry',
                key_id,
                clash,
            )
            continue
        keys[key_id] = public_key
    return keys


def _signer_refusal(
    key_id: object, keys: dict[str, Ed25519PublicKey]
) -> SignatureVerification | None:
    """The refusal of a signature whose key cannot be checked here, or ``None``."""
    if key_id is None:
        if keys:
            return None
        return SignatureVerification(
            ok=False,
            reason='no trusted signing keys are configured '
            '(MODULE_SIGNING_PUBLIC_KEYS)',
            signer_problem='unknown',
        )
    if not isinstance(key_id, str):
        return SignatureVerification(
            ok=False, reason='signature file is unreadable: its key_id is not text'
        )
    shipped = shipped_key(key_id)
    if shipped is not None and shipped.withdrawn:
        return SignatureVerification(
            ok=False,
            key_id=key_id,
            reason=f'Inventari withdrew the signing key {key_id!r}',
            signer_problem='withdrawn',
        )
    if key_id not in keys:
        return SignatureVerification(
            ok=False,
            key_id=key_id,
            reason=f'signing key {key_id!r} is not trusted',
            signer_problem='unknown',
        )
    return None


def verify_module_signature(
    source_dir: Path, meta: ModuleYaml, signature_file: Path | None = None
) -> SignatureVerification:
    """Verify the package signature against the deployment's trusted keys.

    Never mutates anything and never raises for a bad package: the installer
    refuses, with the reason.
    """
    sig_path = signature_file or source_dir / SIGNATURE_FILE
    if not sig_path.exists():
        return SignatureVerification(
            ok=False, reason='no signature file found', outcome='unsigned'
        )

    try:
        data = json.loads(sig_path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:  # JSONDecodeError, UnicodeDecodeError
        return SignatureVerification(
            ok=False,
            reason=f'signature file is unreadable: {exc}',
            outcome='invalid',
        )
    if not isinstance(data, dict):
        # Valid JSON of another shape would raise AttributeError below.
        return SignatureVerification(
            ok=False,
            reason='signature file is unreadable: its JSON is not an object',
            outcome='invalid',
        )

    if data.get('format') != SIGNATURE_FORMAT:
        # No format predates formats (re-sign); an unknown one is a newer Inventari.
        hint = (
            'it predates signature formats; sign the module again'
            if data.get('format') is None
            else 'a newer Inventari may have signed it'
        )
        return SignatureVerification(
            ok=False,
            reason=f'unsupported signature format {data.get("format")!r} — this '
            f'installation reads format {SIGNATURE_FORMAT}; {hint}',
            outcome='invalid',
        )

    if data.get('algorithm') != SUPPORTED_ALGORITHM:
        return SignatureVerification(
            ok=False,
            reason=f'unsupported signature algorithm {data.get("algorithm")!r}',
            outcome='invalid',
        )

    keys = _trusted_keys()
    key_id = data.get('key_id')
    refusal = _signer_refusal(key_id, keys)
    if refusal is not None:
        return refusal
    candidates = {key_id: keys[key_id]} if key_id is not None else keys

    try:
        signature = base64.b64decode(data.get('signature') or '', validate=True)
    except (binascii.Error, ValueError):
        return SignatureVerification(
            ok=False, reason='signature field is not valid base64', outcome='invalid'
        )

    try:
        payload = signed_payload(meta, module_tree_digest(source_dir, meta))
    except ValueError as exc:
        # A refused package (symlinks, unreadable executables) cannot be verified.
        return SignatureVerification(ok=False, reason=str(exc), outcome='invalid')
    for candidate_id, public_key in candidates.items():
        try:
            public_key.verify(signature, payload)
            return SignatureVerification(
                ok=True,
                key_id=candidate_id,
                outcome='verified',
                signature_certified=shipped_key(candidate_id) is not None,
            )
        except InvalidSignature:
            continue

    # A changed package and a different key under the same id fail the same way,
    # so do not claim tampering alone.
    if key_id is not None:
        reason = (
            f'signature does not verify with the key this installation trusts '
            f'as {key_id!r} — the package was modified after signing, or it was '
            f'signed with a different key under that id'
        )
    else:
        reason = (
            'signature matches none of the trusted keys — the package was '
            'modified after signing, or its signer is not one this '
            'installation trusts'
        )
    return SignatureVerification(ok=False, reason=reason, outcome='invalid')
