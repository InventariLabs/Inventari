"""Domain events published by the equipment module.

Other modules subscribe by the plain string values: event names are contracts,
and importing another module's code is not allowed.
"""

from enum import StrEnum


class EquipmentEvent(StrEnum):
    CHECKOUT = 'equipment.checkout'
    CHECKIN = 'equipment.checkin'
