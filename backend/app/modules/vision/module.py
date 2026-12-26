from app.core.define_module import define_module
from app.core.public_api import core_api
from app.core.public_api.llm import LlmCapability
from app.modules.vision._probe import probe as vision_probe
from app.modules.vision.router import router

# Registered at module-load time. The Core owns the connections; a feature declares the
# purpose it needs, and the resolver in :mod:`app.core.llm.registry` binds it at call
# time to the connection the org has marked as the default for VISION.
#
# The probe lets the connection test ask "can this model read a label?", not only "does
# this key work?".
core_api.llm.register_purpose(
    key='vision.extract',
    capability=LlmCapability.VISION,
    label_key='vision:ai.purposeLabel',
    description_key='vision:ai.purposeDesc',
    owner_module='vision',
    probe=vision_probe,
)

module = define_module(router=router)
