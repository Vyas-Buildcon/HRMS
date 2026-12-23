"""Letter templates, AI assistant and notifications.
(Help desk: helpdesk.py · assets: assets.py · benefits: benefits.py · audit logs: reports.py)"""

import os

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from app.auth.module_access import require_write
from app.auth.security import require_auth
from app.errors import ApiError
from app.routes.common import audit, read_body
from app.stores.db_store import db_store
from app.stores.modules_store import modules_store
from app.templates.letter_gallery import LETTER_TEMPLATE_GALLERY, get_gallery_template
from app.utils.jsutil import js_str, now_iso, now_ms, rand_base36, s, truthy

router = APIRouter()

ASSET_TYPES = [
    "LAPTOP", "PHONE", "CHARGER", "TABLET", "HEADSET",
    "CHAIR", "DESK", "CABINET",
    "SOFTWARE_LICENSE", "SUBSCRIPTION",
    "CAR", "BIKE", "OTHER",
]


# -------------------------------------------------------- letter templates

@router.get("/letter-templates")
async def list_letter_templates(user: dict = Depends(require_auth)):
    return {"templates": modules_store.get_letter_templates(user.get("organizationId"))}


@router.get("/letter-templates/gallery")
async def letter_gallery(_: dict = Depends(require_auth)):
    return {"templates": LETTER_TEMPLATE_GALLERY}


@router.post("/letter-templates/gallery/{key}/preview")
async def preview_gallery_template(key: str, request: Request, user: dict = Depends(require_auth)):
    tmpl = get_gallery_template(key)
    if not tmpl:
        raise ApiError(404, "Gallery template not found.")
    body = await read_body(request)
    content = modules_store.merge_letter_tokens(tmpl["content"], body.get("employeeId"), user.get("organizationId"), user)
    return {"success": True, "title": tmpl["title"], "content": content}


@router.post("/letter-templates/gallery/{key}/use")
async def use_gallery_template(key: str, user: dict = Depends(require_write("core_hr"))):
    """Copies a gallery template into the organisation's own (editable) letter templates."""
    tmpl = get_gallery_template(key)
    if not tmpl:
        raise ApiError(404, "Gallery template not found.")
    created = modules_store.create_letter_template({
        "organizationId": user.get("organizationId"),
        "title": tmpl["title"],
        "category": tmpl["category"],
        "subject": tmpl["subject"],
        "content": tmpl["content"],
    })
    return JSONResponse({"success": True, "template": created}, status_code=201)


@router.post("/letter-templates")
async def create_letter_template(request: Request, user: dict = Depends(require_write("core_hr"))):
    body = await read_body(request)
    title, content = body.get("title"), body.get("content")
    if not truthy(title) or not truthy(content):
        raise ApiError(400, "Title and content are required.")
    tmpl = modules_store.create_letter_template({
        "organizationId": user.get("organizationId"),
        "title": title,
        "category": body.get("category") or "OTHER",
        "subject": body.get("subject") or title,
        "content": content,
    })
    return JSONResponse({"success": True, "template": tmpl}, status_code=201)


@router.put("/letter-templates/{tmpl_id}")
async def update_letter_template(tmpl_id: str, request: Request, _: dict = Depends(require_write("core_hr"))):
    body = await read_body(request)
    updated = modules_store.update_letter_template(tmpl_id, {k: body.get(k) for k in ("title", "category", "subject", "content")})
    if not updated:
        raise ApiError(404, "Template not found.")
    return {"success": True, "template": updated}


@router.delete("/letter-templates/{tmpl_id}")
async def delete_letter_template(tmpl_id: str, _: dict = Depends(require_write("core_hr"))):
    if not modules_store.delete_letter_template(tmpl_id):
        raise ApiError(404, "Template not found.")
    return {"success": True}


@router.post("/letter-templates/{tmpl_id}/preview")
async def preview_letter_template(tmpl_id: str, request: Request, user: dict = Depends(require_auth)):
    body = await read_body(request)
    preview = modules_store.preview_letter_template(tmpl_id, body.get("employeeId"), user.get("organizationId"), user)
    if not preview:
        raise ApiError(404, "Template not found.")
    return {"success": True, **preview}


# ------------------------------------------------------------ AI assistant

# OpenAI chat model; override with OPENAI_MODEL in .env (or Vercel's environment variables)
DEFAULT_AI_MODEL = "gpt-4o-mini"
OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"
NO_POLICY_TOKEN = "[NO_POLICY_FOUND]"


def _hrms_rules_context() -> str:
    """Rules the HRMS itself enforces, read from the live settings, so the assistant can answer them
    even when HR has not uploaded a written policy."""
    lines = []
    try:
        from app.routes.attendance_mgmt import settings as att_settings
        a = att_settings()
        lines += [
            f"- Late marks: {a.get('lateMarksAllowed', 3)} late marks are allowed each calendar month; every late day after that counts as a half day (loss of pay). Weekly offs and leave days do not count.",
            f"- Gate pass: {a.get('gatePassHours', 2):g} hours per calendar month to leave early, all at once or split over several days in half-hour steps. "
            "No approval is needed; the reporting manager is informed. Unused hours do not carry over. Taken from the Leave page (Use gate pass) and can be cancelled until used.",
            f"- A day with fewer than {a.get('halfDayMinHours', 4):g} hours worked is a half day; {a.get('fullDayMinHours', 8):g} hours is a full day.",
            f"- Approved overtime is paid at {a.get('otMultiplier', 2):g}x the hourly rate; comp-off credits expire after {a.get('compOffExpiryDays', 60)} days.",
            "- Missed punches are fixed with a regularization request (Attendance page), approved by the reporting manager.",
        ]
    except Exception as err:  # noqa: BLE001
        print("[ai] attendance rules unavailable:", err)
    try:
        from app.routes.leave import _settings as leave_settings, _types as leave_types
        for t in leave_types():
            if not t.get("active", True):
                continue
            bits = [f"{t.get('annualEntitlement', 0):g} days a year" if t.get("paid", True) else "unpaid"]
            if t.get("carryForwardMax"):
                bits.append(f"up to {t['carryForwardMax']:g} days carry forward")
            if t.get("encashable"):
                bits.append(f"up to {t.get('encashMax') or 0:g} days encashable at year end")
            lines.append(f"- Leave type {t.get('name')} ({t.get('code')}): " + ", ".join(bits) + ".")
        sla = leave_settings().get("slaDays")
        lines.append("- Leave is applied from the Leave page and approved by the reporting manager (or their delegate)"
                     + (f"; requests not acted on within {sla} days are escalated." if sla else "."))
    except Exception as err:  # noqa: BLE001
        print("[ai] leave rules unavailable:", err)
    lines.append("- The work e-mail is added by the employee in My Profile; after that all HRMS e-mails go to it. Resignation is raised from My Lifecycle.")
    return "\n".join(lines)


POLICY_CHARS = 12_000   # per policy sent to the assistant
POLICIES_CHARS = 60_000  # all policies together


async def _policy_context(user: dict) -> str:
    """Published policies that apply to the person asking, with the text of their PDFs."""
    from app.routes.policies import _applies, _my_emp, _pstatus
    from app.utils.policy_text import policy_file_text
    emp = _my_emp(user)
    blocks, total = [], 0
    for p in modules_store.get_policies():
        if _pstatus(p) != "PUBLISHED" or not _applies(p, emp):
            continue  # drafts, rejected, archived (replaced) versions and other locations/grades are not policy
        if p.get("storedFileName") and "extractedText" not in p:
            p["extractedText"] = await policy_file_text(p["storedFileName"])  # PDFs uploaded before text was kept
        content = js_str(p.get("content") or "")
        if content.startswith("See the attached document:"):
            content = ""
        text = "\n".join(x for x in (content, p.get("extractedText") or "") if x.strip()) or p.get("summary") or ""
        if not text.strip():
            text = "(The policy document could not be read; refer the employee to the Policies page.)"
        block = (f"Title: {p.get('title')} ({p.get('version') or 'v1'}, effective {p.get('effectiveDate') or '-'})\n"
                 f"Category: {p.get('category')}\nSummary: {p.get('summary') or '-'}\nText:\n{text[:POLICY_CHARS]}\n---")
        if total + len(block) > POLICIES_CHARS:
            break
        blocks.append(block)
        total += len(block)
    return "\n".join(blocks)


@router.post("/ai/chat")
async def ai_chat(request: Request, user: dict = Depends(require_auth)):
    body = await read_body(request)
    prompt = s(body.get("prompt") or body.get("message") or "").strip()
    if not prompt:
        raise ApiError(400, "Prompt is required.")

    policy_context = await _policy_context(user)
    rules_context = _hrms_rules_context()

    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not api_key:
        raise ApiError(500, "OPENAI_API_KEY is not configured on the server.")
    model = (os.environ.get("OPENAI_MODEL") or "").strip() or DEFAULT_AI_MODEL

    full_prompt = f"""You are the vetan.ai HR Assistant for vetan.ai HRMS.
Here is the complete list of official company policies currently registered in the organization:
{policy_context or 'No written company policies uploaded yet.'}

Rules the HRMS applies automatically (current settings; these are official too):
{rules_context}

Employee Query: "{prompt}"

Instructions:
1. Answer the employee's query accurately using the company policies and the HRMS rules above.
2. You may also answer general questions about what you can do and how to use the HRMS (where to apply leave, take a gate pass, raise a ticket, update the profile). For these, do not use the token below.
3. If the query is about a company rule that neither the policies nor the HRMS rules cover, you MUST start your response with the exact token "{NO_POLICY_TOKEN}" and state politely that no official company policy was found for this query, then ask the employee if they would like you to raise an HR Support Ticket to the People Operations team for this query. Never invent a policy.
4. Be professional, helpful, and concise."""

    import httpx

    try:
        async with httpx.AsyncClient(timeout=45) as client:
            res = await client.post(
                OPENAI_CHAT_URL,
                headers={"Authorization": f"Bearer {api_key}"},
                json={"model": model, "messages": [{"role": "user", "content": full_prompt}], "temperature": 0.2},
            )
    except httpx.HTTPError as err:
        print("Error in AI Assistant Chat:", err)
        raise ApiError(502, "The AI assistant could not reach OpenAI. Please try again.")
    if res.status_code != 200:
        try:
            detail = (res.json().get("error") or {}).get("message") or res.text[:300]
        except ValueError:
            detail = res.text[:300]
        print(f"OpenAI error {res.status_code}:", detail)
        if res.status_code == 401:
            raise ApiError(502, "The AI assistant is not available: the server's OpenAI API key was rejected.")
        if res.status_code == 429:
            raise ApiError(503, "The AI assistant is busy or out of OpenAI credit. Please try again later.")
        raise ApiError(502, f"The AI assistant failed: {detail}")

    try:
        raw_reply = res.json()["choices"][0]["message"]["content"] or ""
    except (ValueError, KeyError, IndexError, TypeError):
        raise ApiError(502, "The AI assistant returned an unexpected answer.")
    payload = {"reply": raw_reply, "noPolicyFound": False}
    if NO_POLICY_TOKEN in raw_reply:
        reply = raw_reply.replace(NO_POLICY_TOKEN, "").strip()
        if "raise" not in reply.lower() and "ticket" not in reply.lower():
            reply += "\n\nWould you like me to raise an HR Support Ticket to the People Operations team for this query?"
        payload = {"reply": reply, "noPolicyFound": True, "pendingQuery": prompt}
    return payload


@router.post("/ai/raise-ticket")
async def ai_raise_ticket(request: Request, user: dict = Depends(require_auth)):
    body = await read_body(request)
    query = s(body.get("query") or body.get("prompt") or "Unresolved Policy Query").strip()
    name = f"{user.get('firstName')} {user.get('lastName')}"

    from app.routes.helpdesk import _migrate, settings as hd_settings, ticket_categories
    from datetime import datetime, timedelta, timezone
    _migrate()
    tid = f"tkt_{now_ms()}_{rand_base36(4)}"
    ticket = {"_id": tid, "ticketNumber": f"HR-TKT-{len(modules_store.tickets) + 1001}", "employeeId": user.get("employeeId"),
              "employeeName": name, "raisedByUserId": user["_id"], "category": "POLICY", "queue": ticket_categories().get("POLICY", "HR"), "confidential": False,
              "subject": f"Policy query: {query[:50]}{'...' if len(query) > 50 else ''}",
              "description": f'Raised via the HR assistant for the query: "{query}"', "priority": "MEDIUM", "status": "OPEN",
              "createdAt": now_iso(), "dueAt": (datetime.now(timezone.utc) + timedelta(hours=hd_settings()["slaHours"]["MEDIUM"])).isoformat().replace("+00:00", "Z"),
              "escalationLevel": 0, "slaBreached": False, "comments": [], "history": [{"action": "CREATED", "at": now_iso(), "by": name}]}
    modules_store.tickets[tid] = ticket
    for agent in [u for u in db_store.users.values() if u.get("role") == "HR"]:
        db_store.notifications.insert(0, {
            "_id": f"notif_{now_ms()}_{rand_base36(5)}",
            "recipientUserId": agent["_id"],
            "title": f"New policy query ticket ({ticket['ticketNumber']})",
            "message": f'{name} raised ticket {ticket["ticketNumber"]}: "{query}".',
            "type": "HELPDESK",
            "isRead": False,
            "createdAt": now_iso(),
        })

    audit(user, "HR_TICKET_RAISED_FROM_CHATBOT", "HR_REQUESTS", "HrRequest", ticket["_id"], {
        "ticketNumber": ticket["ticketNumber"], "query": query,
    })
    return {
        "success": True,
        "ticketNumber": ticket["ticketNumber"],
        "reply": f"✅ HR Support Ticket #{ticket['ticketNumber']} has been created for your query!\n\n"
                 "Our People Operations team has been notified and will review your request and get back to you shortly.",
    }


# ------------------------------------------------------------ notifications

def _is_mine(n: dict, user_id: str) -> bool:
    return n.get("recipientUserId") in (user_id, "ALL")


@router.get("/notifications")
async def notifications(user: dict = Depends(require_auth)):
    return {"notifications": [n for n in db_store.notifications if _is_mine(n, user["_id"])]}


@router.post("/notifications/mark-all-read")
async def mark_all_read(user: dict = Depends(require_auth)):
    for n in db_store.notifications:
        if _is_mine(n, user["_id"]):
            n["isRead"] = True
    return {"success": True}


@router.post("/notifications/{notif_id}/read")
async def mark_read(notif_id: str, _: dict = Depends(require_auth)):
    notif = next((n for n in db_store.notifications if n.get("_id") == notif_id), None)
    if notif:
        notif["isRead"] = True
    return {"success": True}
