"""
Permanent deletion of an employee: their record, login, uploaded files and every record that belongs to them.

Kept on purpose, because they are not one person's data:
- the audit log (who did what, including this deletion),
- complaints to the committee (ICC tickets, POSH cases), so a complaint cannot be erased by deleting someone,
- company totals (payroll runs, journals, payment batches), which hold amounts but no employee details,
- 360 feedback this person already gave to colleagues, which is anonymous and belongs to the colleague.
"""

from typing import Any, Optional

from app.database.persistence import BINDINGS
from app.errors import ApiError
from app.services import file_store
from app.stores.db_store import db_store
from app.stores.modules_store import modules_store
from app.stores.pms_store import pms_store

# Handled one by one below, or kept (see above)
_SKIP = ("users", "employees", "auditLogs", "assets", "poshCases", "attendanceSummaries", "pms360Assignments")
_EMPLOYEE_FIELDS = ("employeeId", "rateeId", "fromEmployeeId", "toEmployeeId")
_USER_FIELDS = ("userId", "recipientUserId", "raisedByUserId", "ownerUserId")

_LABELS = {
    "payslips": "payslips", "attendanceRecords": "attendance records", "leaveRequests": "leave requests", "documents": "documents",
    "expenseClaims": "expense claims", "loans": "loans", "onboardingSubmissions": "onboarding records", "fullFinalSettlements": "final settlements",
}


def _owned(name: str, key: Any, doc: Any, emp_id: str, user_ids: set) -> bool:
    if key == emp_id:
        return True  # stored under the employee's id (leave balances, tax declarations, ...)
    if not isinstance(doc, dict):
        return False
    if name == "tickets" and doc.get("queue") == "ICC":
        return False
    return any(doc.get(f) == emp_id for f in _EMPLOYEE_FIELDS) or any(doc.get(f) in user_ids for f in _USER_FIELDS)


def _user_ids(emp: dict) -> set:
    return {u["_id"] for u in db_store.users.values() if u["_id"] == emp.get("userId") or u.get("employeeId") == emp["_id"]}


def _collect(emp: dict) -> dict:
    """{collection name: [keys (maps) or documents (lists)]} of the records that belong to this employee."""
    emp_id, user_ids = emp["_id"], _user_ids(emp)
    out: dict = {}
    for b in BINDINGS:
        if b.name in _SKIP:
            continue
        c = b.container()
        if isinstance(c, dict):
            found = [k for k, v in c.items() if _owned(b.name, k, v, emp_id, user_ids)]
        else:
            found = [v for v in c if _owned(b.name, None, v, emp_id, user_ids)]
        if found:
            out[b.name] = found
    # The referral that brought this person in holds the same personal details and resume
    candidates = set(out.get("jobCandidates", []))
    referrals = [k for k, r in modules_store.referrals.items() if r.get("candidateId") in candidates]
    if referrals:
        out["referrals"] = sorted(set(out.get("referrals", [])) | set(referrals))
    return out


def summary(emp: dict) -> dict:
    """What a deletion would remove, for the confirmation message."""
    found = _collect(emp)
    counts = {label: len(found[name]) for name, label in _LABELS.items() if found.get(name)}
    return {"counts": counts, "total": sum(len(v) for v in found.values())}


def blocker(emp: dict) -> Optional[str]:
    """Why this employee cannot be deleted yet: something is still in progress that needs their record."""
    from app.routes.assets import pending_assets  # avoids a circular import
    emp_id = emp["_id"]
    assets = pending_assets(emp_id)
    if assets:
        return f"They still hold company assets ({', '.join(a.get('assetTag') or a.get('name') or 'asset' for a in assets)}). Record the return first."
    months = sorted({p.get("month") or "" for p in modules_store.payslips.values()
                     if p.get("employeeId") == emp_id and p.get("status") in ("PENDING_APPROVAL", "APPROVED")})
    if months:
        return f"Their salary for {', '.join(months)} is prepared but not paid yet. Release or reject that payroll first."
    if any(c.get("employeeId") == emp_id and c.get("status") == "PAYMENT_PREPARED" for c in modules_store.expenseClaims.values()):
        return "They have an expense claim in a payment batch that is not released yet. Release the batch first."
    return None


def _files(value: Any, found: set) -> None:
    """(kind, stored name) of every uploaded file mentioned anywhere in a record."""
    if isinstance(value, list):
        for v in value:
            _files(v, found)
    elif isinstance(value, dict):
        for k, v in value.items():
            if isinstance(v, str) and v:
                if k == "storedFileName":
                    found.add(("documents", v))
                elif k == "resumeStoredFileName":
                    found.add(("resumes", v))
                elif k == "fileUrl" and v.startswith("/uploads/documents/"):
                    found.add(("documents", v.rsplit("/", 1)[-1]))
            else:
                _files(v, found)


def _clear_references(emp_id: str) -> None:
    """Colleagues' records that point at the deleted person."""
    for e in db_store.employees.values():
        if e.get("reportingManagerId") == emp_id:
            e.pop("reportingManagerId", None)
            e.pop("reportingManagerName", None)
        if (e.get("leaveDelegate") or {}).get("delegateId") == emp_id:
            e.pop("leaveDelegate", None)
    for d in db_store.departments.values():
        if d.get("headEmployeeId") == emp_id:
            d.pop("headEmployeeId", None)
            d.pop("headName", None)
    for sh in db_store.shifts.values():
        if emp_id in (sh.get("assignedEmployeeIds") or []):
            sh["assignedEmployeeIds"] = [i for i in sh["assignedEmployeeIds"] if i != emp_id]
    # Requests waiting for this person go on as they do for someone without a manager
    for store in (modules_store.leaveRequests, modules_store.attendanceRequests, modules_store.expenseClaims, modules_store.assetRequests):
        for r in store.values():
            if r.get("approverId") == emp_id:
                r["approverId"] = None
                if store is modules_store.assetRequests and r.get("status") == "PENDING_MANAGER":
                    r["status"] = "PENDING_ISSUE"
    for month in modules_store.attendanceSummaries.values():
        if isinstance(month.get("rows"), dict):
            month["rows"].pop(emp_id, None)
    for key, a in list(pms_store.pms360Assignments.items()):
        if a.get("rateeId") == emp_id or (a.get("raterId") == emp_id and a.get("status") == "PENDING"):
            pms_store.pms360Assignments.pop(key)


async def delete_employee_data(emp: dict) -> dict:
    """Removes the employee and everything that belongs to them. Returns what was removed."""
    reason = blocker(emp)
    if reason:
        raise ApiError(409, f"This employee cannot be deleted yet. {reason}")
    emp_id, user_ids = emp["_id"], _user_ids(emp)
    found = _collect(emp)
    result = summary(emp)

    # Files first: if storage fails, nothing else has changed and the deletion can be repeated
    files: set = set()
    _files(emp, files)
    for b in BINDINGS:
        c = b.container()
        for item in found.get(b.name, []):
            doc = c[item] if isinstance(c, dict) else item
            if b.name == "referrals" and doc.get("storedFileName"):
                files.add(("resumes", doc["storedFileName"]))
            _files(doc, files)
    for kind, stored in files:
        await file_store.delete(kind, stored)
    for user_id in user_ids:
        await file_store.delete_uploads_of(user_id)

    for b in BINDINGS:
        items = found.get(b.name)
        if not items:
            continue
        c = b.container()
        if isinstance(c, dict):
            for key in items:
                c.pop(key, None)
        else:
            gone = {id(v) for v in items}
            c[:] = [v for v in c if id(v) not in gone]
    _clear_references(emp_id)
    for user_id in user_ids:
        db_store.users.pop(user_id, None)
    db_store.employees.pop(emp_id, None)
    return {**result, "files": len(files)}
