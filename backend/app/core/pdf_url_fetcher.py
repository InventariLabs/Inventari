"""Stop PDF rendering from fetching URLs on the server's behalf.

WeasyPrint resolves every ``img src`` and CSS ``url()`` from the server's own
network position, and templates are written by organization members: an SSRF
to cloud metadata or internal ports, echoed into the page. The HTML sanitizer
keeps ``img[src]``, ``a[href]`` and ``style`` on purpose, so the limit is here:
only ``data:`` URIs resolve, and a refused resource is left out of the render.
"""

from weasyprint.urls import URLFetcher

_ALLOWED_PROTOCOLS = ('data',)


def data_only_fetcher() -> URLFetcher:
    """A fetcher that resolves only ``data:`` URIs.

    One per render: ``URLFetcher`` keeps per-request state.
    """
    return URLFetcher(allowed_protocols=_ALLOWED_PROTOCOLS)
