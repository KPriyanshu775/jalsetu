> **Update:** real server-side sign-in now exists. See [SERVER_LOGIN.md](SERVER_LOGIN.md). The rest of this page describes the older browser-only mode, which is used when `VITE_API_URL` is not set.

# Sign-in, sign-up and Google

## What exists now (demo)

- Sign-in with a user ID (staff) or email (citizens) and a password. Roles: citizen, employee, supervisor, administrator. Public visitors need no account.
- Citizens can create their own account. Staff accounts are created only by an administrator (Admin dashboard, "Create a staff account"). Nobody can sign themselves up as staff.
- Passwords are salted and hashed with SHA-256 in the browser, accounts created in the demo are kept in `localStorage`, and the session lives in `sessionStorage` (20-minute idle timeout, 5 failed attempts lock sign-in for 30 seconds).
- **This is a demonstration, not security.** Anyone can read the code and edit the browser state. Do not use it for real data.

## Google sign-in

The "Continue with Google" button only works when a Google OAuth client ID is provided at build time.

1. In Google Cloud Console create an OAuth client of type **Web application**.
2. Add the site's origin(s) to **Authorised JavaScript origins** (for example `http://localhost:5173` and the production host).

Google sign-in creates **citizen** accounts only. An existing staff ID can never be taken over through Google.

In the demo the Google token is read in the browser without verification. A real deployment must send the ID token to the backend, verify its signature, audience and expiry with Google's public keys, and only then create a session.

## Production plan (backend)

1. Users table with Argon2id or bcrypt password hashes, role, status and created-by.
2. `POST /api/auth/login`, `/register`, `/google`, `/logout`, `/me`; short-lived access tokens in HttpOnly, Secure, SameSite cookies.
3. Role checks on every API route, so changing the page cannot grant access.
4. Rate limiting, an audit table, email verification and password reset.
5. Staff accounts created by administrators only, with forced password change on first sign-in.
