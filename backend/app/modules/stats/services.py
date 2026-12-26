"""Analytics: re-exports what the router and the module's public API import, so a caller
does not have to know which sub-module holds a function.
"""

from ._alerts_service import get_smart_alerts_async
from ._purchase_service import get_purchase_patterns_async
from .query_service import get_expense_forecast

__all__ = [
    'get_expense_forecast',
    'get_smart_alerts_async',
    'get_purchase_patterns_async',
]
