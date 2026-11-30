# Server-side login (sign-in, sign-up, roles)

Sign-in is checked by the FastAPI server. Passwords are hashed with Argon2id, sessions are signed HttpOnly cookies
(8 hours, or 20 minutes without activity), and the role always comes from the account stored on the server.

| Who | How the account is made | Sign-in tab |
|---|---|---|
| Citizen (public) | Self sign-up with email and password | Citizen |
| Employee, Supervisor | Created by an administrator (Admin page) | Staff |
| Administrator | First one from the command line; later ones by an administrator | Administrator |

The tab only checks that you picked the right door. Choosing another tab never changes what an account can do, and a
wrong tab is refused.

## Run it on your computer

Backend (Terminal 1):

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
BOOTSTRAP_ADMIN_PASSWORD='Choose#AStrongOne1' uvicorn app.main:app --port 8000
```

The first start creates `backend/data/jalsetu_auth.db` (SQLite) and the administrator `ADM-0001` with that password.
You are asked to change it after the first sign-in. To create the first administrator interactively instead, run
`python -m app.create_admin ADM-0001` and leave out `BOOTSTRAP_ADMIN_PASSWORD`.

Frontend (Terminal 2):

```bash
cd frontend
echo "VITE_API_URL=http://localhost:8000" > .env.local
npm install
npm run dev
```

Open http://localhost:5173, choose the Administrator tab and sign in as `ADM-0001`. Create employees and
supervisors on the Admin page. Without `VITE_API_URL` the portal falls back to browser-only accounts.

Tests: `cd backend && pytest` (25 tests, including role checks, lockout and session invalidation).

## Accounts

Everyone signs in with a **user ID and password** created inside JalSetu. No external account (Gmail, Google or other) is used.

- **Citizens** create their own account on the sign-up tab and choose a user ID of 4 to 30 letters, digits, dots, dashes or underscores (for example `asha.verma`). A citizen ID can never look like a staff ID.
- **Staff and administrators** get an ID such as `EMP-0007` or `ADM-0001` and a first password from an administrator, and must change that password at the first sign-in.
- A forgotten password is reset by an administrator (Administrator dashboard, accounts).

## Settings (environment variables)

| Variable | Meaning |
|---|---|
| `AUTH_DATABASE_URL` | Defaults to SQLite. Use a PostgreSQL URL in production. |
| `AUTH_SECRET` | Signs session cookies. If unset, a random one is saved in `backend/data/.auth_secret`. Set it explicitly in production. |
| `AUTH_COOKIE_SECURE` | Set `true` when served over HTTPS. |
| `CORS_ORIGINS` | Extra allowed web addresses, comma separated. |
| `AUTH_MAX_ATTEMPTS`, `AUTH_LOCK_SECONDS` | Lockout after N wrong passwords (default 5) for this many seconds (default 300). |
| `BOOTSTRAP_ADMIN_ID`, `BOOTSTRAP_ADMIN_PASSWORD` | Creates the first administrator when none exists. |

## Before a public launch

- Serve the site and API over HTTPS on the same site (for example `app.example.org` and `api.example.org`), set `AUTH_COOKIE_SECURE=true`, and list the site in `CORS_ORIGINS`.
- Use PostgreSQL and a fixed `AUTH_SECRET`.
- The per-address failed-attempt limit is kept in memory and counts the proxy address if you sit behind a reverse proxy. Add rate limiting at the proxy too.
- Add email for verification and password reset. Today a forgotten password is reset by an administrator.
- Work orders and service requests are still stored in the browser. Moving them to the database is the next step.

## Work orders

Work orders are stored on the server (table `work_orders`) when `VITE_API_URL` is set.

- `GET /api/work-orders` — supervisors and administrators see all; a field employee sees only their own.
- `POST /api/work-orders` — supervisor or administrator assigns to an active field employee.
- `PATCH /api/work-orders/{id}` — the assignee (or a supervisor/administrator) updates status, progress, report and remarks.

Other protections: every `/api/*` route is limited per IP (`RATE_LIMIT_PER_MINUTE`, default 300), responses carry `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Cache-Control: no-store`, and an administrator can reset a user's password from the Accounts table (the user must choose a new one at next sign-in).
