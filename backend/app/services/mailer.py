"""
Outgoing e-mail for the HRMS (interview invitations, offer letters, onboarding invites).

Providers are tried in order: Resend -> Brevo -> SMTP (see the project's .env). If none is
configured, the mail is not lost: it is written to the in-memory outbox and the API tells
the UI that it was only "simulated", so nothing is silently pretended to be delivered.
"""

import asyncio
import base64
import html as html_lib
import json
import os
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import make_msgid
from typing import Optional

import httpx

from app.utils.jsutil import format_en_in, ist_medium_short, js_str, letter_date, now_iso, now_ms, rand_int
from app.utils.salary_structure import compute_salary_structure

outbox: list = []

# Used only when MAIL_FROM is not set. The sender's domain must be verified with the mail provider.
DEFAULT_FROM = "vetan.ai HR <noreply@vyasbuildcon.com>"


def _resend_api_key() -> Optional[str]:
    key = os.environ.get("RESEND_API_KEY")
    if not key or key.strip() == "" or key in ("YOUR_RESEND_API_KEY_HERE", "change-me") or len(key) < 10:
        return None
    return key.strip()


def _brevo_api_key() -> Optional[str]:
    key = os.environ.get("BREVO_API_KEY") or os.environ.get("BREVO_KEY") or os.environ.get("VITE_BREVO_API_KEY")
    if not key or key.strip() == "" or key == "change-me" or len(key) < 10:
        return None
    return key.strip()


def _smtp_configured() -> bool:
    return bool(
        os.environ.get("SMTP_HOST")
        and os.environ.get("SMTP_USER")
        and (os.environ.get("SMTP_PASS") or os.environ.get("SMTP_KEY"))
    )


def sender_address() -> str:
    """The From address outgoing mail actually uses (shown to HR so they know who sent it)."""
    return os.environ.get("MAIL_FROM") or os.environ.get("RESEND_FROM") or DEFAULT_FROM


def _attachments(mail: dict) -> list:
    """mail["attachments"]: [{filename, content (bytes), contentType}]"""
    return [a for a in (mail.get("attachments") or []) if a.get("filename") and a.get("content") is not None]


def _smtp_send(host: str, port: int, secure: bool, user: str, password: str, from_addr: str, mail: dict) -> str:
    msg = EmailMessage()
    msg["From"] = from_addr
    msg["To"] = mail["to"]
    if mail.get("cc"):
        msg["Cc"] = mail["cc"]
    msg["Subject"] = mail["subject"]
    msg["Message-ID"] = make_msgid()
    msg.set_content(mail.get("text") or "")
    msg.add_alternative(mail.get("html") or "", subtype="html")
    for a in _attachments(mail):
        maintype, _, subtype = (a.get("contentType") or "application/octet-stream").partition("/")
        msg.add_attachment(a["content"], maintype=maintype, subtype=subtype.split(";")[0] or "octet-stream", filename=a["filename"])

    context = ssl.create_default_context()
    if secure:
        with smtplib.SMTP_SSL(host, port, context=context, timeout=30) as server:
            server.login(user, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=30) as server:
            server.ehlo()
            if server.has_extn("starttls"):
                server.starttls(context=context)
                server.ehlo()
            server.login(user, password)
            server.send_message(msg)
    return msg["Message-ID"]


def preferred_address(to):
    """Once an employee has a work e-mail, everything addressed to them (their login or personal
    e-mail) goes to the work e-mail instead. Other addresses, such as candidates', are unchanged."""
    if not isinstance(to, str) or "@" not in to:
        return to
    from app.stores.db_store import db_store  # local: the store is loaded after this module
    clean = to.strip().lower()
    login_ids = {u["_id"] for u in db_store.users.values() if (u.get("email") or "").strip().lower() == clean}
    for e in db_store.employees.values():
        work = (e.get("workEmail") or "").strip()
        if work and "@" in work and (e.get("userId") in login_ids or (e.get("personalEmail") or "").strip().lower() == clean):
            return work
    return to


async def send_mail(mail: dict) -> dict:
    """mail: {to, subject, html, text, cc?}. Returns {delivered, simulated, messageId?, error?}."""
    mail_id = f"mail_{now_ms()}_{rand_int(1000)}"
    result = {"delivered": False, "simulated": True, "error": "Email simulated in outbox"}

    to = preferred_address(mail.get("to"))
    if not to or not isinstance(to, str) or "@" not in to or "." not in to:
        return {"delivered": False, "simulated": True, "error": "Invalid recipient email address provided."}

    resend_key = _resend_api_key()
    brevo_key = _brevo_api_key()
    raw_from = os.environ.get("MAIL_FROM") or os.environ.get("RESEND_FROM") or DEFAULT_FROM

    errors: list = []
    sent: Optional[dict] = None
    any_provider = bool(resend_key or brevo_key or _smtp_configured())

    if resend_key:
        print(f"[mailer] Attempting Resend API call to recipient: {to} from {raw_from}")
        payload = {
            "from": raw_from,
            "to": [to],
            "subject": mail.get("subject"),
            "html": mail.get("html"),
            "text": mail.get("text"),
        }
        if mail.get("cc"):
            payload["cc"] = [mail["cc"]]
        if _attachments(mail):
            payload["attachments"] = [
                {"filename": a["filename"], "content": base64.b64encode(a["content"]).decode()} for a in _attachments(mail)
            ]
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                resp = await client.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                    json=payload,
                )
            data = resp.json() if resp.content else {}
            if resp.status_code >= 400:
                msg = data.get("message") if isinstance(data, dict) else None
                msg = msg or json.dumps(data) or f"HTTP {resp.status_code}"
                # Reported as a failure (never as delivered); Brevo / SMTP are tried next if configured
                print(f"[mailer] Resend refused the e-mail to {to}:", msg)
                errors.append(f"Resend: {msg}")
            else:
                sent = {"delivered": True, "simulated": False, "messageId": data.get("id")}
        except Exception as err:  # noqa: BLE001
            print(f"[mailer] Resend could not be reached for {to}:", err)
            errors.append(f"Resend: {err or 'request failed'}")

    if not sent and brevo_key:
        sender_name = "vetan.ai HR"
        sender_email = "noreply@vyasbuildcon.com"
        match = re.match(r"^(.*?)\s*<(.+)>$", raw_from)
        if match:
            sender_name = re.sub(r"^[\"']|[\"']$", "", match.group(1).strip())
            sender_email = match.group(2).strip()
        elif "@" in raw_from:
            sender_email = raw_from.strip()

        if brevo_key.startswith("xsmtpsib-"):
            try:
                message_id = await asyncio.to_thread(
                    _smtp_send,
                    "smtp-relay.brevo.com",
                    587,
                    False,
                    os.environ.get("BREVO_SMTP_USER") or os.environ.get("SMTP_USER") or sender_email,
                    brevo_key,
                    raw_from,
                    mail,
                )
                sent = {"delivered": True, "simulated": False, "messageId": message_id}
            except Exception as err:  # noqa: BLE001
                print("[mailer] Brevo SMTP exception:", err)
                errors.append(f"Brevo: {err or 'SMTP failed'}")
        else:
            body = {
                "sender": {"name": sender_name, "email": sender_email},
                "to": [{"email": to}],
                "subject": mail.get("subject"),
                "htmlContent": mail.get("html"),
                "textContent": mail.get("text"),
            }
            if mail.get("cc"):
                body["cc"] = [{"email": mail["cc"]}]
            if _attachments(mail):
                body["attachment"] = [
                    {"name": a["filename"], "content": base64.b64encode(a["content"]).decode()} for a in _attachments(mail)
                ]
            try:
                async with httpx.AsyncClient(timeout=20) as client:
                    resp = await client.post(
                        "https://api.brevo.com/v3/smtp/email",
                        headers={"accept": "application/json", "api-key": brevo_key, "content-type": "application/json"},
                        json=body,
                    )
                try:
                    data = resp.json()
                except ValueError:
                    data = {}
                if resp.status_code >= 400:
                    print("[mailer] Brevo API error:", data)
                    errors.append(f"Brevo: {(data or {}).get('message') or f'HTTP {resp.status_code}'}")
                else:
                    sent = {"delivered": True, "simulated": False, "messageId": (data or {}).get("messageId")}
            except Exception as err:  # noqa: BLE001
                print("[mailer] Brevo exception:", err)
                errors.append(f"Brevo: {err or 'request failed'}")

    if not sent and _smtp_configured():
        port = int(os.environ.get("SMTP_PORT") or 587)
        secure_env = os.environ.get("SMTP_SECURE")
        secure = secure_env == "true" if secure_env else port == 465
        try:
            message_id = await asyncio.to_thread(
                _smtp_send,
                os.environ["SMTP_HOST"],
                port,
                secure,
                os.environ["SMTP_USER"],
                os.environ.get("SMTP_PASS") or os.environ.get("SMTP_KEY") or "",
                raw_from,
                mail,
            )
            sent = {"delivered": True, "simulated": False, "messageId": message_id}
        except Exception as err:  # noqa: BLE001
            print("[mailer] SMTP exception:", err)
            errors.append(f"SMTP: {err or 'send failed'}")

    if sent:
        result = {k: v for k, v in sent.items() if v is not None}
    elif any_provider:
        # A provider is configured but refused or failed: the user action still succeeds, the
        # e-mail is kept in the outbox and reported as FAILED (not as sent or simulated).
        summary = " | ".join(errors) or "External provider failed"
        print("[mailer] Delivery failed:", summary)
        result = {"delivered": False, "simulated": False, "error": f"Not delivered: {summary}"}

    stored = {k: v for k, v in mail.items() if k != "attachments"}
    if mail.get("attachments"):
        stored["attachmentNames"] = [a.get("filename") for a in mail["attachments"]]
    outbox.insert(0, {**stored, "id": mail_id, "from": sender_address(), "sentAt": now_iso(), "result": result})
    del outbox[200:]
    return result


# ------------------------------------------------------------------
# Templates
# ------------------------------------------------------------------

def _company() -> str:
    return os.environ.get("COMPANY_NAME") or "vetan.ai"


def esc(v) -> str:
    return html_lib.escape("" if v is None else js_str(v), quote=True).replace("&#x27;", "&#39;")


def inr(n) -> str:
    return "₹" + format_en_in(n, 2, 2)


def _shell(title: str, body: str) -> str:
    c = esc(_company())
    return f"""<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;border:1px solid #e2e8f0">
<tr><td style="background:#0f172a;color:#ffffff;padding:20px 28px;border-radius:12px 12px 0 0;font-size:18px;font-weight:bold">{c}<div style="font-size:12px;font-weight:normal;color:#cbd5e1;margin-top:4px">{esc(title)}</div></td></tr>
<tr><td style="padding:28px;font-size:14px;line-height:1.6">{body}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b">This is an automated message from the {c} HR team.</td></tr>
</table></td></tr></table></body></html>"""


async def send_notice_mail(recipients: list, subject: str, intro: str, rows: list,
                           closing: str = "Open the HRMS to take action.") -> list:
    """Send one email per recipient ({name, email}); returns [{email, delivered}]."""
    table = "".join(
        f'<tr><td style="padding:6px 10px;border:1px solid #e2e8f0;background:#f8fafc;width:170px">{esc(k)}</td>'
        f'<td style="padding:6px 10px;border:1px solid #e2e8f0">{esc(v)}</td></tr>'
        for k, v in rows if v not in (None, "")
    )
    text_rows = "\n".join(f"{k}: {v}" for k, v in rows if v not in (None, ""))
    results, seen = [], set()
    for r in recipients:
        email = (r.get("email") or "").strip()
        if not email or email.lower() in seen:
            continue
        seen.add(email.lower())
        html = _shell(subject, f"<p>Hi {esc(r.get('name') or 'there')},</p><p>{esc(intro)}</p>"
                               f'<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px;margin:12px 0">{table}</table>'
                               f"<p>{esc(closing)}</p>")
        result = await send_mail({"to": email, "subject": subject, "html": html,
                                  "text": f"Hi {r.get('name') or 'there'},\n\n{intro}\n\n{text_rows}\n\n{closing}"})
        results.append({"email": email, "delivered": bool(result.get("delivered")), "simulated": bool(result.get("simulated"))})
    return results


MODE_LABEL = {"IN_PERSON": "In person", "VIDEO": "Video call", "PHONE": "Phone call"}

_KV_ROW = '<tr><td style="padding:6px 12px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:bold;{width}">{k}</td><td style="padding:6px 12px;border:1px solid #e2e8f0">{v}</td></tr>'


def build_interview_email(d: dict) -> dict:
    company = _company()
    subject = f"Interview invitation - {js_str(d.get('jobTitle'))} at {company}"
    mode = d.get("mode")
    if mode == "IN_PERSON":
        where_label = "Venue"
    elif mode == "VIDEO":
        where_label = "Meeting link"
    else:
        where_label = "Contact number"
    rows = [
        ("Position", d.get("jobTitle")),
        ("Date", d.get("date")),
        ("Time", f"{js_str(d.get('time'))} ({js_str(d.get('durationMinutes'))} min)"),
        ("Mode", MODE_LABEL.get(mode)),
        (where_label, d.get("locationOrLink")),
        ("Interviewer", d.get("interviewer")),
    ]
    table = "".join(_KV_ROW.format(width="width:150px", k=esc(k), v=esc(v)) for k, v in rows)
    notes = d.get("notes")
    html = _shell(
        "Interview invitation",
        f"""<p>Dear {esc(d.get('candidateName'))},</p>
<p>Thank you for your interest in the <b>{esc(d.get('jobTitle'))}</b> position. We are pleased to invite you for an interview. Details are below:</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:12px 0">{table}</table>
{f'<p><b>Additional notes:</b> {esc(notes)}</p>' if notes else ''}
<p>Please reply to this e-mail to confirm your availability. If you need to reschedule, let us know as early as possible.</p>
<p>Best regards,<br/>{esc(d.get('hrName'))}<br/>HR Team, {esc(company)}</p>""",
    )
    rows_text = "\n".join(f"{k}: {'undefined' if v is None else js_str(v)}" for k, v in rows)
    notes_text = f"\nNotes: {notes}\n" if notes else ""
    text = f"""Dear {js_str(d.get('candidateName'))},

We are pleased to invite you for an interview for the {js_str(d.get('jobTitle'))} position.

{rows_text}
{notes_text}
Please reply to confirm your availability.

Best regards,
{js_str(d.get('hrName'))}
HR Team, {company}"""
    return {"subject": subject, "html": html, "text": text}


def build_offer_email(d: dict) -> dict:
    company = _company()
    s = compute_salary_structure(d.get("annualCtc"))
    subject = f"Offer of employment - {js_str(d.get('jobTitle'))} at {company}"

    def line(label: str, m, y, bold: bool = False) -> str:
        b = "font-weight:bold;background:#f1f5f9;" if bold else ""
        return (
            f'<tr><td style="padding:5px 10px;border:1px solid #e2e8f0;{b}">{esc(label)}</td>'
            f'<td style="padding:5px 10px;border:1px solid #e2e8f0;text-align:right;{b}">{inr(m)}</td>'
            f'<td style="padding:5px 10px;border:1px solid #e2e8f0;text-align:right;{b}">{inr(y)}</td></tr>'
        )

    breakup = f"""<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:12px;margin:8px 0">
<tr style="background:#0f172a;color:#fff"><td style="padding:6px 10px">Component</td><td style="padding:6px 10px;text-align:right">Monthly (INR)</td><td style="padding:6px 10px;text-align:right">Yearly (INR)</td></tr>
{''.join(line(l['label'], l['monthly'], l['yearly']) for l in s['wages'])}
{line(s['totalWages']['label'], s['totalWages']['monthly'], s['totalWages']['yearly'], True)}
{''.join(line(l['label'], l['monthly'], l['yearly']) for l in s['allowances'])}
{line(s['totalAllowances']['label'], s['totalAllowances']['monthly'], s['totalAllowances']['yearly'], True)}
{line('TOTAL CTC', s['totalCtc']['monthly'], s['totalCtc']['yearly'], True)}
</table>"""

    reporting_to = d.get("reportingTo")
    notes = d.get("notes")
    to_lines = [js_str(d.get("candidateName")), *(ln.strip() for ln in js_str(d.get("candidateAddress") or "").splitlines() if ln.strip())]
    company_address = js_str(d.get("companyAddress") or "")
    letter_head = (f"<p>{f'<b>{esc(company)}</b><br/>{esc(company_address)}<br/><br/>' if company_address else ''}"
                   f"Date: {esc(letter_date())}</p><p>To,<br/>{'<br/>'.join(esc(ln) for ln in to_lines)}</p>")
    reporting_row = _KV_ROW.format(width="", k="Reporting to", v=esc(reporting_to)) if reporting_to else ""
    html = _shell(
        "Offer of employment",
        f"""{letter_head}
<p>Dear {esc(d.get('candidateName'))},</p>
<p>We are delighted to offer you the position of <b>{esc(d.get('jobTitle'))}</b> in the <b>{esc(d.get('department'))}</b> department at {esc(company)}.</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:12px 0">
{_KV_ROW.format(width="width:170px", k="Annual CTC", v=inr(d.get('annualCtc')))}
{_KV_ROW.format(width="", k="Date of joining", v=esc(d.get('joiningDate')))}
{_KV_ROW.format(width="", k="Work location", v=esc(d.get('location')))}
{reporting_row}
{_KV_ROW.format(width="", k="Offer valid till", v=esc(d.get('validTill')))}
</table>
<p><b>Compensation breakup</b></p>{breakup}
{f'<p><b>Additional terms:</b> {esc(notes)}</p>' if notes else ''}
<p>This offer is subject to satisfactory background verification and submission of the required documents. To accept, please reply to this e-mail with your confirmation on or before <b>{esc(d.get('validTill'))}</b>.</p>
<p>We look forward to welcoming you to the team.</p>
<p>Warm regards,<br/>{esc(d.get('hrName'))}<br/>HR Team, {esc(company)}</p>""",
    )
    head_text = (f"{company}\n{company_address}\n\n" if company_address else "") + f"Date: {letter_date()}\n\nTo,\n" + "\n".join(to_lines)
    reporting_text = f"Reporting to: {reporting_to}\n" if reporting_to else ""
    notes_text = f"\nAdditional terms: {notes}\n" if notes else ""
    text = f"""{head_text}

Dear {js_str(d.get('candidateName'))},

We are delighted to offer you the position of {js_str(d.get('jobTitle'))} ({js_str(d.get('department'))}) at {company}.

Annual CTC: {inr(d.get('annualCtc'))}
Date of joining: {js_str(d.get('joiningDate'))}
Work location: {js_str(d.get('location'))}
{reporting_text}Offer valid till: {js_str(d.get('validTill'))}
{notes_text}
This offer is subject to satisfactory background verification. Please reply to this e-mail to accept on or before {js_str(d.get('validTill'))}.

Warm regards,
{js_str(d.get('hrName'))}
HR Team, {company}"""
    return {"subject": subject, "html": html, "text": text}


def build_rejection_email(d: dict) -> dict:
    company = _company()
    subject = f"Application Update - {js_str(d.get('jobTitle'))} at {company}"
    html = _shell(
        "Application Update",
        f"""<p>Dear {esc(d.get('candidateName'))},</p>
<p>Thank you for your interest in the <b>{esc(d.get('jobTitle'))}</b> position at {esc(company)} and for taking the time to speak with our team.</p>
<p>While we were deeply impressed with your background and qualifications, we have decided to move forward with other candidates whose experience more closely matches our current openings.</p>
<p>We will keep your resume on file for future opportunities that may arise. We wish you the absolute best in your job search and professional career.</p>
<p>Best regards,<br/>{esc(d.get('hrName'))}<br/>HR Team, {esc(company)}</p>""",
    )
    text = (
        f"Dear {js_str(d.get('candidateName'))},\n\nThank you for your interest in the {js_str(d.get('jobTitle'))} position at {company}. "
        f"While we were impressed with your background, we have decided to move forward with other candidates. "
        f"We wish you the very best in your career.\n\nBest regards,\n{js_str(d.get('hrName'))}\nHR Team, {company}"
    )
    return {"subject": subject, "html": html, "text": text}


def build_onboarding_invite_email(d: dict) -> dict:
    company = _company()
    subject = f"Welcome to {company} - set up your account"
    expiry = ist_medium_short(d.get("expiresAt")) + " IST"
    hr_name = d.get("hrName") or "HR Team"
    link = esc(d.get("setupLink"))

    html = _shell(
        "Welcome aboard",
        f"""<p>Hi {esc(d.get('firstName'))},</p>
<p>Welcome to <b>{esc(company)}</b>! Your HR team has created your employee account. To get started, create your password and complete your onboarding.</p>
<p style="margin:24px 0"><a href="{link}" style="background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Set up your password</a></p>
<p style="font-size:12px;color:#475569">If the button does not work, copy and paste this link into your browser:<br/><a href="{link}" style="color:#0f172a;word-break:break-all">{link}</a></p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:12px 0">
{_KV_ROW.format(width="width:170px", k="Your login email", v=esc(d.get('loginEmail')))}
{_KV_ROW.format(width="", k="Link valid until", v=esc(expiry) + " (48 hours)")}
</table>
<p><b>This link is valid for 48 hours and can be used only once.</b> If it expires, please ask HR to send you a new one.</p>
<p style="font-size:12px;color:#475569">If you were not expecting this email, you can safely ignore it.</p>
<p>Warm regards,<br/>{esc(hr_name)}<br/>{esc(company)}</p>""",
    )
    text = f"""Hi {js_str(d.get('firstName'))},

Welcome to {company}! Your HR team has created your employee account. Create your password and complete your onboarding using the link below:

{js_str(d.get('setupLink'))}

Your login email: {js_str(d.get('loginEmail'))}
This link is valid for 48 hours (until {expiry}) and can be used only once. If it expires, please ask HR to send you a new one.

If you were not expecting this email, you can safely ignore it.

Warm regards,
{hr_name}
{company}"""
    return {"subject": subject, "html": html, "text": text}


def build_onboarding_revision_email(d: dict) -> dict:
    company = _company()
    subject = f"Action Required: Onboarding Corrections Needed - {company}"
    revisions = d.get("revisions") or []
    hr_name = d.get("hrName") or "HR Team"

    items_html = "".join(
        f"""
    <div style="margin-bottom:14px;padding:14px;background:#fef2f2;border:1px solid #fecdd3;border-radius:10px">
      <div style="font-weight:bold;color:#991b1b;font-size:13px;margin-bottom:6px">
        {idx + 1}. {esc(r.get('sectionTitle'))}
      </div>
      <div style="color:#7f1d1d;font-size:13px;line-height:1.5;background:#ffffff;padding:10px;border-radius:6px;border:1px solid #fee2e2">
        {esc(r.get('remarks'))}
      </div>
    </div>"""
        for idx, r in enumerate(revisions)
    )
    items_text = "\n\n".join(f"{i + 1}. {js_str(r.get('sectionTitle'))}:\n   {js_str(r.get('remarks'))}" for i, r in enumerate(revisions))
    count = len(revisions)

    html = _shell(
        "Onboarding Corrections Required",
        f"""<p>Dear {esc(d.get('candidateName'))},</p>
<p>The HR team has reviewed your submitted onboarding dossier and requested revisions in <b>{count} section{'s' if count > 1 else ''}</b>:</p>
{items_html}
<p style="margin-top:20px">Please sign in to your employee account to edit the required sections and resubmit your details for final verification:</p>
<p style="margin:20px 0"><a href="{esc(d.get('loginUrl'))}" style="background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold;display:inline-block">Edit Onboarding Details</a></p>
<p style="font-size:12px;color:#64748b">Once you update and resubmit the sections, HR will review the changes and finalize your clearance.</p>
<p>Best regards,<br/>{esc(hr_name)}<br/>{esc(company)}</p>""",
    )
    text = f"""Dear {js_str(d.get('candidateName'))},

The HR team has reviewed your submitted onboarding dossier and requested revisions in {count} section(s):

{items_text}

Please sign in to your employee account to edit the required sections:
{js_str(d.get('loginUrl'))}

Best regards,
{hr_name}
{company}"""
    return {"subject": subject, "html": html, "text": text}
