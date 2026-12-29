from typing import Literal

from pydantic import BaseModel, Field

from app.core.module_manifest_schema import ModuleCategory
from app.core.shipped_module_keys import SignatureAuthority


class ModuleInfo(BaseModel):
    name: str
    display_name: str
    description: str
    icon: str
    module_type: Literal['core', 'official', 'cloud', 'community']
    #: Declared resources the module touches: information for the operator deciding to
    #: switch it on, not a security boundary. No default, so "not declared" cannot read
    #: as "touches nothing".
    capabilities: list[str]
    # The store groups by this, so a module without a launcher tile can still be found.
    category: ModuleCategory = 'other'
    requires: list[str] = []
    #: Companions the module integrates with but does not need. The store
    #: warns when one is switched off; enabling is never blocked by it.
    optional_requires: list[str] = []
    version: str = '0.1.0'
    #: None means nobody signed the module, never "Core Team" (see
    #: ModuleManifest.author). Both fields come from the package's own ``module.yaml``,
    #: so they are a claim until ``signature_status`` is 'verified': the digest covers
    #: that file.
    author: str | None = None
    license: str | None = None
    #: What the install verified about the package; None for a module that is part of
    #: the tree.
    signature_status: Literal['verified', 'unsigned'] | None = None
    #: The key id a verified signature belongs to. Never set for an
    #: unsigned install: there is nobody to name.
    signed_by: str | None = None
    #: Whose key that is: 'inventari' certifies the module, 'inventari_withdrawn' did
    #: until Inventari withdrew the key, 'operator' is one this installation lists.
    signature_authority: SignatureAuthority | None = None
    homepage: str | None = None
    requires_api_key: bool = False
    is_trusted: bool = False
    is_always_on: bool = False
    safety_warnings: list[str] = []
    is_configured: bool = True
    is_premium: bool = False
    degraded: bool = False
    #: Which of the module's startup steps failed. The store withholds the list from
    #: everyone who cannot act on it. Empty when the module is healthy or the failure
    #: could not be named.
    degraded_parts: list[str] = []
    #: Whether this installation has screens for the module:
    #: 'present'    — it does (everything in the tree, and every complete install)
    #: 'headless'   — the module ships none and never claimed to
    #: 'incomplete' — it ships some, and this installation did not get them
    frontend_state: Literal['present', 'headless', 'incomplete'] = 'present'


class ModuleToggle(BaseModel):
    module_name: str
    enabled: bool


class FocusModeRequest(BaseModel):
    module_name: str = Field(min_length=1, max_length=50)


class PersonalFocus(BaseModel):
    """The one module a member chose to see; null for the whole application."""

    focus_module: str | None = Field(min_length=1, max_length=50)


class FocusModeDiff(BaseModel):
    """The planned change of the enabled set for entering single-module focus mode.

    ``cascade_reasons`` maps each module of the cascade to the module it requires that
    goes away (``warnings`` says the same as English text with technical names).
    ``final_enabled_modules`` is the enabled set the mode settles on.
    """

    focus_module: str
    enable: list[str]
    disable: list[str]
    cascade_disable: list[str]
    cascade_reasons: dict[str, str]
    disable_all: list[str]
    unchanged: list[str]
    manual_kept: list[str]
    final_enabled_modules: list[str]
    warnings: list[str] = Field(default_factory=list)


class FocusModeResponse(BaseModel):
    applied: bool
    focus_module: str | None = None
    enabled_modules: list[str] = Field(default_factory=list)
    diff: FocusModeDiff | None = None
