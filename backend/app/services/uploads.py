"""
Storage for uploaded files (documents, resumes, logos).

- Locally files are written to backend/uploads/<folder>/<storedFileName>.
- On Vercel the disk is read-only and not shared between instances, so files are kept in
  MongoDB GridFS (bucket "uploads", named "<folder>/<storedFileName>").
- Reads look on disk first, then in GridFS, so files saved either way keep working.
"""

import mimetypes
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from fastapi import UploadFile
from fastapi.responses import FileResponse, Response
from gridfs import AsyncGridFSBucket
from gridfs.errors import NoFile

from app.config import ON_VERCEL
from app.database import persistence
from app.errors import ApiError

_CHUNK = 1024 * 1024


def _gridfs_name(directory: Path, stored: str) -> str:
    return f"{directory.name}/{stored}"


def _bucket() -> AsyncGridFSBucket:
    db = persistence.database()
    if db is None:
        raise ApiError(503, "File storage is not available.")
    return AsyncGridFSBucket(db, bucket_name="uploads")


async def write(upload: UploadFile, directory: Path, stored: str, max_bytes: int) -> int:
    """Save the upload as `stored` in `directory`; returns its size. ApiError(400) when larger than max_bytes."""
    if ON_VERCEL:
        data = bytearray()
        while chunk := await upload.read(_CHUNK):
            data.extend(chunk)
            if len(data) > max_bytes:
                raise ApiError(400, "File too large")
        await _bucket().upload_from_stream(
            _gridfs_name(directory, stored), bytes(data),
            metadata={"contentType": upload.content_type or "application/octet-stream"},
        )
        return len(data)

    target = directory / stored
    size = 0
    try:
        with open(target, "wb") as out:
            while chunk := await upload.read(_CHUNK):
                size += len(chunk)
                if size > max_bytes:
                    raise ApiError(400, "File too large")
                out.write(chunk)
    except ApiError:
        target.unlink(missing_ok=True)
        raise
    return size


async def file_response(directory: Path, stored: str, filename: Optional[str] = None, inline: bool = False) -> Optional[Response]:
    """Response with the stored file (download name `filename`), or None when it does not exist."""
    physical = directory / stored
    if physical.is_file():
        return FileResponse(physical, filename=filename, content_disposition_type="inline" if inline else "attachment")
    if persistence.database() is None:
        return None
    try:
        stream = await _bucket().open_download_stream_by_name(_gridfs_name(directory, stored))
    except NoFile:
        return None
    data = await stream.read()
    media_type = (stream.metadata or {}).get("contentType") or mimetypes.guess_type(filename or stored)[0] or "application/octet-stream"
    headers = {}
    if filename:
        headers["Content-Disposition"] = f"{'inline' if inline else 'attachment'}; filename*=utf-8''{quote(filename)}"
    return Response(data, media_type=media_type, headers=headers)
