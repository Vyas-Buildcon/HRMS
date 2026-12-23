"""
Wipe all data from the HRMS database, keeping only the super admin and HR logins.

Kept:
  - users whose e-mail is SUPERADMIN_EMAIL / HR_EMAIL (from backend/.env), or whose id is
    usr_superadmin / usr_hr (the accounts the app creates from those settings)
  - their employee profiles and their organisation
Everything else (employees, attendance, payroll, documents, uploaded files, audit logs, ...)
is deleted.

Usage (from the backend folder):
    .venv\\Scripts\\python scripts\\reset_data.py            # dry run: shows what would be deleted
    .venv\\Scripts\\python scripts\\reset_data.py --apply    # actually delete

Uses MONGODB_URI / MONGODB_DB_NAME from backend/.env (or the environment). Without
MONGODB_URI it resets the local file (backend/data/hrms_store.json) instead.
"""

import argparse
import json
import os
import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_ROOT))

from app.config import DATA_FILE  # noqa: E402  (also loads backend/.env)

META = "_meta"
VERSIONS_ID = "versions"
KEEP_USER_IDS = {"usr_superadmin", "usr_hr"}


def keep_emails() -> set:
    return {
        (os.environ.get(k) or "").strip().lower()
        for k in ("SUPERADMIN_EMAIL", "HR_EMAIL")
        if (os.environ.get(k) or "").strip()
    }


def is_kept_user(user: dict, emails: set) -> bool:
    return user.get("_id") in KEEP_USER_IDS or (user.get("email") or "").strip().lower() in emails


def plan(users: list, employees: list, emails: set):
    kept_users = [u for u in users if is_kept_user(u, emails)]
    user_ids = {u["_id"] for u in kept_users}
    emp_ids = {u.get("employeeId") for u in kept_users if u.get("employeeId")}
    kept_emps = [e for e in employees if e.get("_id") in emp_ids or e.get("userId") in user_ids]
    org_ids = {u.get("organizationId") for u in kept_users if u.get("organizationId")}
    return user_ids, {e["_id"] for e in kept_emps}, org_ids


def strip_links(emp: dict) -> dict:
    """Clear references to people that are being deleted."""
    for key in ("managerId", "reportingManagerId", "reportingManagerName", "reportingManagerCode"):
        emp.pop(key, None)
    return emp


def reset_mongo(uri: str, db_name: str, apply: bool) -> None:
    from pymongo import MongoClient

    client = MongoClient(uri, serverSelectionTimeoutMS=8000)
    db = client[db_name]
    db.command("ping")
    print(f'Database: "{db_name}" on {uri.split("@")[-1].split("?")[0]}')

    emails = keep_emails()
    users = list(db["users"].find({}))
    employees = list(db["employees"].find({}))
    user_ids, emp_ids, org_ids = plan(users, employees, emails)

    print("\nKeeping:")
    for u in users:
        if u["_id"] in user_ids:
            print(f'  user  {u["_id"]:<20} {u.get("email")}  ({u.get("role")})')
    if not user_ids:
        print("  (no matching super admin / HR user yet: they will be created on first sign-in)")

    collections = [c for c in db.list_collection_names() if c != META and not c.startswith("system.")]
    print("\nDeleting:")
    total = 0
    for name in sorted(collections):
        if name == "users":
            flt = {"_id": {"$nin": list(user_ids)}}
        elif name == "employees":
            flt = {"_id": {"$nin": list(emp_ids)}}
        elif name == "organizations":
            flt = {"_id": {"$nin": list(org_ids)}}
        else:
            flt = {}
        n = db[name].count_documents(flt)
        if n:
            print(f"  {name:<30} {n}")
            total += n
        if apply and n:
            db[name].delete_many(flt)
    print(f"  {'TOTAL':<30} {total}")

    if not apply:
        print("\nDry run only. Re-run with --apply to delete.")
        return

    for emp_id in emp_ids:
        emp = db["employees"].find_one({"_id": emp_id})
        if emp:
            db["employees"].replace_one({"_id": emp_id}, strip_links(emp))

    # Bump every collection version so running app instances drop their cached copy.
    names = set(collections) | set(((db[META].find_one({"_id": VERSIONS_ID}) or {}).get("collections") or {}).keys())
    if names:
        db[META].update_one({"_id": VERSIONS_ID}, {"$inc": {f"collections.{n}": 1 for n in names}}, upsert=True)
    print("\nDone. Restart / redeploy the backend to be safe.")


def reset_file(apply: bool) -> None:
    path = Path(DATA_FILE)
    print(f"MONGODB_URI not set. Local data file: {path}")
    if not path.exists():
        print("Nothing to reset (file does not exist).")
        return
    # File format: {collection: [{"key": id, "value": doc, "seq": n?}, ...]}
    data = json.loads(path.read_text(encoding="utf-8"))

    def docs(name: str) -> list:
        return [{"_id": i.get("key"), **(i.get("value") or {})} for i in data.get(name) or []]

    user_ids, emp_ids, org_ids = plan(docs("users"), docs("employees"), keep_emails())
    print(f"Keeping users: {sorted(user_ids) or 'none'}")
    for name, items in sorted(data.items()):
        print(f"  {name:<30} {len(items) if isinstance(items, list) else 0} records")
    if not apply:
        print("Dry run only. Re-run with --apply to reset the file.")
        return
    keep = {"users": user_ids, "employees": emp_ids, "organizations": org_ids}
    out = {}
    for name, items in data.items():
        ids = keep.get(name) or set()
        kept = [i for i in (items or []) if i.get("key") in ids]
        if name == "employees":
            for i in kept:
                strip_links(i.get("value") or {})
        out[name] = kept
    path.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Done. Restart the backend.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="actually delete (default is a dry run)")
    args = parser.parse_args()
    uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URI")
    if uri:
        reset_mongo(uri, os.environ.get("MONGODB_DB_NAME") or "zenith_hrms", args.apply)
    else:
        reset_file(args.apply)


if __name__ == "__main__":
    main()
