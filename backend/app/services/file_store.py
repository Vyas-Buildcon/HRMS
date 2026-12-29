"""
Uploaded files (employee documents, policy PDFs, resumes, company logos).

With MongoDB configured, files are stored in GridFS (bucket "uploads", filename
"<kind>/<storedFileName>"), so they survive serverless deploys and stay private.
Without MongoDB (local development) they are written under UPLOADS_DIR.
Reads check GridFS first and fall back to the disk, so files uploaded before the
switch to GridFS still open locally.
"""

from pathlib import Path
from typing import Optional

from gridfs import AsyncGridFSBucket

from app.config import IS_VERCEL, UPLOADS_DIR
from app.database import persistence

KINDS = ("documents", "resumes", "logos")
BUCKET = "uploads"


def _disk_path(kind: str, stored: str) -> Path:
    # stored names are generated server-side (timestamp_random.ext), but never trust a path
    return UPLOADS_DIR / kind / Path(stored).name


def _bucket() -> Optional[AsyncGridFSBucket]:
    database = persistence.get_db()
    return AsyncGridFSBucket(database, bucket_name=BUCKET) if database is not None else None


async def save(kind: str, stored: str, data: bytes, content_type: str, original_name: str, owner_user_id: Optional[str] = None) -> None:
    assert kind in KINDS
    bucket = _bucket()
    if bucket is not None:
        await bucket.upload_from_stream(
            f"{kind}/{stored}", data,
            metadata={"contentType": content_type, "originalName": original_name, "kind": kind,
                      **({"ownerUserId": owner_user_id} if owner_user_id else {})},
        )
        return
    if IS_VERCEL:
        raise RuntimeError("MONGODB_URI must be set to store uploads on Vercel.")
    target = _disk_path(kind, stored)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)


async def delete(kind: str, stored: str) -> None:
    """Removes a stored file for good. A file that is already gone is not an error."""
    assert kind in KINDS
    bucket = _bucket()
    if bucket is not None:
        async for grid_file in bucket.find({"filename": f"{kind}/{stored}"}):
            await bucket.delete(grid_file._id)
    if not IS_VERCEL:
        _disk_path(kind, stored).unlink(missing_ok=True)


async def delete_uploads_of(user_id: str) -> None:
    """Removes files a user uploaded in onboarding but never submitted (known in GridFS only)."""
    bucket = _bucket()
    if bucket is not None:
        async for grid_file in bucket.find({"metadata.ownerUserId": user_id}):
            await bucket.delete(grid_file._id)


async def read(kind: str, stored: str) -> Optional[tuple]:
    """(bytes, content_type) or None when the file does not exist."""
    assert kind in KINDS
    bucket = _bucket()
    if bucket is not None:
        cursor = bucket.find({"filename": f"{kind}/{stored}"}).sort("uploadDate", -1).limit(1)
        async for grid_file in cursor:
            stream = await bucket.open_download_stream(grid_file._id)
            data = await stream.read()
            return data, (grid_file.metadata or {}).get("contentType") or "application/octet-stream"
    path = _disk_path(kind, stored)
    if path.is_file():
        return path.read_bytes(), None
    return None
