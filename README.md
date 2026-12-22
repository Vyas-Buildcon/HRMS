# Vetan.ai HRMS

```
greenticker-hrms/
├── frontend/          React 19 + Vite + Tailwind SPA (dev server on :3000)
│   ├── src/           pages, components, services, types, shared (salaryStructure.ts)
│   ├── public/        static assets (favicon, PDFs)
│   └── index.html
└── backend/           FastAPI + MongoDB API (Python, on :5000)
    ├── app/
    │   ├── main.py    entry point (routers, error handling, static files)
    │   ├── config.py  settings read from the project's .env
    │   ├── routes/    API endpoints, one module per area (auth, employees, payroll, ...)
    │   ├── auth/      JWT + bcrypt, RBAC permissions
    │   ├── stores/    in-memory data stores (initial contents are empty)
    │   ├── database/  MongoDB / JSON-file persistence
    │   ├── services/  mailer (Resend, Brevo, SMTP)
    │   ├── utils/     salary structure, geofence, overtime, JS-compatible helpers
    │   └── templates/ letter template gallery
    ├── data/          local JSON copy of the data (hrms_store.json)
    ├── uploads/       runtime uploads (created automatically, git-ignored)
    └── requirements.txt
```
The root `package.json` only holds the launcher scripts that start both apps.

## Prerequisites
- Python 3.12+ (tested with 3.14) and Node.js 20+
- MongoDB running locally (or set `MONGODB_URI`); without it the data is kept in `backend/data/hrms_store.json`

## Setup
```bash
npm install          # root helper (concurrently)
npm run install:all  # backend/.venv + Python packages, frontend packages
```
All settings live in one `.env` file in the project root, read by both the backend and the
frontend dev server: JWT secret, MongoDB, mail, OpenAI (AI assistant), initial logins, and `VITE_BACKEND_URL`
(where the Vite dev server sends `/api`; defaults to http://localhost:5000). It is not in git.

## Run (development)
```bash
npm run dev          # backend on http://localhost:5000, frontend on http://localhost:3000
```
Open http://localhost:3000. The Vite dev server proxies `/api` and `/uploads` to the backend.
Interactive API docs: http://localhost:5000/api/docs

Run them separately with `npm run dev:backend` / `npm run dev:frontend`, or start the backend by hand:
```powershell
cd backend
.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 5000
```

## First sign-in
There is no demo data and no role switcher: the app starts empty. The initial logins come from
the project's `.env` (on Vercel, from the project's environment variables):

```
ORG_NAME="Your Company"
SUPERADMIN_EMAIL=...      # SUPER_ADMIN role
SUPERADMIN_PASSWORD=...
HR_EMAIL=...              # HR role
HR_PASSWORD=...
```

Each account is created the first time it signs in. Everyone else is added from the app
(Employee Directory / Onboarding Queue). Change these passwords after the first sign-in.

## Production
```bash
npm run build        # builds frontend/dist
npm start            # backend serves the API and frontend/dist on :5000
```

## Deploy on Vercel
`vercel.json` builds `frontend/dist` as the static site and runs the backend as a Python
function (`api/index.py`) for `/api/*` and `/uploads/*`. In the Vercel project leave
**Root Directory** empty (repo root) and the framework preset on **Other**.

Serverless functions have no writable disk and no background tasks, so on Vercel:
- data lives only in MongoDB (`MONGODB_URI` is required, e.g. MongoDB Atlas, with network access
  allowed from anywhere `0.0.0.0/0`); the first request creates the (empty) database,
- uploaded files are stored in MongoDB GridFS instead of `backend/uploads/`,
- PMS reminders and exit deactivation run from daily Vercel Cron jobs (`vercel.json`),
- uploads are limited to ~4.5 MB per request (Vercel's request body limit).

Environment variables to set in the Vercel project: `MONGODB_URI`, `MONGODB_DB_NAME`,
`JWT_SECRET` (32+ chars, required), `CRON_SECRET`, `APP_ENV=production`, `APP_URL`
(the site URL, used in e-mailed links), `CORS_ORIGINS` (the site URL), plus the mail and
`OPENAI_API_KEY` (and optional `OPENAI_MODEL`) settings you use, and the initial-login variables below. Python packages come from the root `requirements.txt`
(keep it in sync with `backend/requirements.txt`).
