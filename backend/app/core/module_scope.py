"""Which context tags and records belong to a vertical module, read from the
modules' ``CategoryDeclaration.context_tag``. It keeps their data out of the
default Inventory view.

No session and no organization, so sync and async callers share it.
"""

from app.core.module_registry import module_registry


def get_claimed_context_tags() -> set[str]:
    """Context tags declared by every registered module, enabled or not.

    Data outlives the module that wrote it: reading only the enabled set would
    drop an organization's laptops among the unclaimed once ``equipment`` is
    switched off. It is also a property of the build, so it costs no query.
    """
    claimed: set[str] = set()
    for mod in module_registry.get_all():
        declarations = mod.metadata.categories
        for cat in declarations:
            if cat.context_tag:
                claimed.add(cat.context_tag)
    return claimed


def get_claimed_modules() -> set[str]:
    """Names of the registered modules that declare a category context tag.

    An item's ``module_name`` is measured against this set. Registered, not
    enabled, for the reason :func:`get_claimed_context_tags` gives.
    """
    claimed: set[str] = set()
    for mod in module_registry.get_all():
        declarations = mod.metadata.categories
        if any(cat.context_tag for cat in declarations):
            claimed.add(mod.metadata.name)
    return claimed


def get_context_tags_of(module_name: str) -> set[str]:
    """The context tags one named module declares.

    A tag need not equal the module's name: ``equipment`` uses one word for
    both, a 'library' module declaring ``context_tag='media'`` does not.
    """
    for mod in module_registry.get_all():
        if mod.metadata.name != module_name:
            continue
        declarations = mod.metadata.categories
        return {cat.context_tag for cat in declarations if cat.context_tag}
    return set()
