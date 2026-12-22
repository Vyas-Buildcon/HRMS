"""Plain text of policy documents, so the HR assistant can answer from uploaded PDFs."""

import asyncio
import io
from typing import Optional

MAX_PAGES = 60
MAX_CHARS = 60_000  # stored per policy; the assistant uses a shorter slice of it


def _pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:  # pypdf missing: the policy still saves, only the assistant cannot read the PDF
        print("[policies] pypdf is not installed; PDF text cannot be read.")
        return ""
    try:
        reader = PdfReader(io.BytesIO(data))
        parts = []
        for page in reader.pages[:MAX_PAGES]:
            parts.append(page.extract_text() or "")
            if sum(len(p) for p in parts) > MAX_CHARS:
                break
        text = "\n".join(p.strip() for p in parts if p.strip())
        return " ".join(text.split(" "))[:MAX_CHARS]
    except Exception as err:  # noqa: BLE001  (scanned / encrypted / damaged PDFs)
        print("[policies] Could not read PDF text:", err)
        return ""


async def pdf_text(data: Optional[bytes]) -> str:
    if not data or not data[:5].startswith(b"%PDF"):
        return ""
    return await asyncio.to_thread(_pdf_text, data)


async def policy_file_text(stored_file_name: Optional[str]) -> str:
    """Text of a policy's stored PDF ('' when there is none or it has no text layer)."""
    if not stored_file_name:
        return ""
    from app.services import file_store
    found = await file_store.read("documents", stored_file_name)
    return await pdf_text(found[0] if found else None)
