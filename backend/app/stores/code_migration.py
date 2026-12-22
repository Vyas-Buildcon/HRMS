"""One-time change of employee codes from the old RHA-nnn series to RVG-nnn.

Runs when the data is loaded and is recorded in systemSettings["codeMigrations"], so it never runs twice.
Every stored copy of an old code is replaced (employee records, reporting-manager codes, attendance,
assets, benefits, documents, ...), except the audit trail, which is never edited, and payslips and payroll
runs, which stay as they were issued. Free text such as old notifications is not rewritten.
"""

import re

from app.utils.jsutil import now_iso

OLD_PREFIX, NEW_PREFIX = "RHA", "RVG"
KEEP_AS_ISSUED = ("auditLogs", "payslips", "payrollRuns")
_OLD_CODE = re.compile(rf"^{OLD_PREFIX}-(\d+)$")


def _replace(value, mapping: dict):
    if isinstance(value, str):
        return mapping.get(value, value)
    if isinstance(value, dict):
        for k, v in value.items():
            new = _replace(v, mapping)
            if new is not v:
                value[k] = new
        return value
    if isinstance(value, list):
        for i, v in enumerate(value):
            new = _replace(v, mapping)
            if new is not v:
                value[i] = new
        return value
    return value


def rename_employee_codes(bindings, db_store, settings: dict) -> None:
    done = settings.setdefault("codeMigrations", {"_id": "codeMigrations"})
    if done.get("rhaToRvg"):
        return
    used = {(e.get("employeeCode") or "").strip().upper() for e in db_store.employees.values()}
    mapping, skipped = {}, []
    for emp in db_store.employees.values():
        code = (emp.get("employeeCode") or "").strip().upper()
        m = _OLD_CODE.match(code)
        if not m:
            continue
        new = f"{NEW_PREFIX}-{m.group(1)}"
        if new in used:  # someone already has the new code: leave this one for HR to fix
            skipped.append(code)
            continue
        mapping[emp["employeeCode"]] = new
        mapping[code] = new
    done["rhaToRvg"] = now_iso()
    if not mapping:
        return
    for b in bindings:
        if b.name not in KEEP_AS_ISSUED:
            _replace(b.container(), mapping)
    db_store.log_audit({
        "userId": "system", "userEmail": "system", "role": "SYSTEM", "action": "EMPLOYEE_CODES_RENAMED", "module": "EMPLOYEE",
        "entity": "Employee", "entityId": "all",
        "details": {"renamed": len({v for v in mapping.values()}), "from": OLD_PREFIX, "to": NEW_PREFIX, "skipped": skipped},
    })
