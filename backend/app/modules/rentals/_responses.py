"""Response shapes the module's routers share."""

from __future__ import annotations

from fastapi import Response


def pdf_response(pdf: bytes, filename: str) -> Response:
    return Response(
        content=pdf,
        media_type='application/pdf',
        headers={'Content-Disposition': f'attachment; filename="{filename}.pdf"'},
    )
