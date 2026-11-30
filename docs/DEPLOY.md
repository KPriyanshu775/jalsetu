# Deploying JalSetu

The root `Dockerfile` builds the website and serves it, with the API, from one address.

## Render (about 10 minutes)
1. Push the project to GitHub.
2. In Render choose **New → Blueprint** and select the repository. `render.yaml` creates the web service and a PostgreSQL database.
3. Before the first start set `BOOTSTRAP_ADMIN_PASSWORD` (a strong password, 12+ characters). `AUTH_SECRET` and `DEVICE_API_KEY` are generated for you.
4. Add `SITE_URL` (your Render or custom domain) and, to send password-reset emails, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`.
5. Open the site, sign in as `ADM-0001`, and change the password. Create staff accounts from the Admin page.

## Any server with Docker
```
docker build -t jalsetu .
docker run -p 8000:8000 -e AUTH_DATABASE_URL=sqlite:////data/auth.db -e AUTH_SECRET=<long random> \
  -e DEVICE_API_KEY=<long random> -e BOOTSTRAP_ADMIN_PASSWORD=<strong password> \
  -e AUTH_COOKIE_SECURE=false -v jalsetu-data:/data jalsetu
```
Use `AUTH_COOKIE_SECURE=true` once the site is served over HTTPS (put it behind Caddy, nginx or the host's HTTPS).

## After deploying
- Sensors post to `POST /api/sensors/readings` with the `X-Device-Key` header (see `SENSOR_INTAKE.md`).
- Administrators can import a pipe register (CSV or GeoJSON) from the Admin page and create staff accounts.
- Back up the database daily (the host's managed backups for PostgreSQL, or copy the SQLite file).
