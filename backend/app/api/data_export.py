"""An administrator takes a copy of everything the organization has."""

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_admin_user
from app.api.uploads import get_media_user
from app.core import db_facade
from app.core.contracts import UserContextDTO
from app.core.deps import get_async_db, require_org
from app.core.file_storage.service import FileStorageService
from app.core.utils import content_disposition
from app.i18n.service import get_current_lang
from app.schemas.data_export import DataExportResponse
from app.services.identity_service import get_current_user_context
from app.services.organization_export import _job as export_jobs

router = APIRouter()


@router.post(
    '', response_model=DataExportResponse, status_code=status.HTTP_202_ACCEPTED
)
async def ask_for_data_export(
    current_user: UserContextDTO = Depends(get_current_admin_user),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> DataExportResponse:
    """Start making the copy; one already being made is answered with."""
    require_org(current_user)
    job, is_new = await export_jobs.start_async(db, current_user)
    # Committed before the task starts: it reads the job from its own session.
    await db.commit()
    if is_new:
        export_jobs.spawn(job.id, db_facade.AsyncSessionLocal, get_current_lang())
    return export_jobs.describe(job)


@router.get('', response_model=DataExportResponse | None)
async def read_data_export(
    current_user: UserContextDTO = Depends(get_current_admin_user),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> DataExportResponse | None:
    """The organization's last copy while it is kept, or ``null``."""
    require_org(current_user)
    job = await export_jobs.read_latest_async(db, current_user)
    return None if job is None else export_jobs.describe(job)


async def get_downloading_admin(
    user: Any = Depends(get_media_user),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> UserContextDTO:
    """The administrator following a download link, which carries the refresh
    cookie and no bearer header."""
    await db.refresh(user, ['organization'])
    context = await get_current_user_context(current_user=user, db=db)
    return await get_current_admin_user(context)


@router.get('/{job_id}/file', response_model=None)
async def download_data_export(
    job_id: UUID,
    current_user: UserContextDTO = Depends(get_downloading_admin),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> StreamingResponse:
    """The finished ZIP, streamed; each download is journalled."""
    require_org(current_user)
    job, path = await export_jobs.read_done_async(db, current_user, job_id)
    return StreamingResponse(
        FileStorageService().iter_chunks(path),
        media_type='application/zip',
        headers={
            'Content-Length': str(job.size_bytes),
            'Content-Disposition': content_disposition(
                f'inventari-data-{job.created_at:%Y-%m-%d}.zip'
            ),
            'Cache-Control': 'no-store',
        },
    )
