"""Network helpers shared across modules."""

from fastapi import Request


def get_client_ip(request: Request) -> str:
    """Client IP as resolved by the ASGI server.

    ``X-Forwarded-For`` is not read here: Uvicorn already applies it for a trusted
    proxy (``--forwarded-allow-ips``), and parsing it would trust any caller.
    """
    return request.client.host if request.client else 'unknown'
