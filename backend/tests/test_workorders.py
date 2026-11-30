import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture(scope="module", autouse=True)
def client():
    with TestClient(app) as c:
        yield c



def _sign_in(c, ident, pw, portal):
    return c.post("/api/auth/login", json={"identifier": ident, "password": pw, "portal": portal})


def _admin():
    c = TestClient(app)
    assert _sign_in(c, "ADM-0001", "Boot#Admin2026", "admin").status_code == 200
    return c


def test_work_order_flow():
    admin = _admin()
    for uid in ("EMP-7001", "EMP-7002"):
        r = admin.post("/api/admin/users", json={"id": uid, "name": f"Worker {uid}", "title": "Technician", "role": "field", "password": "Temp#Pass2026x"})
        assert r.status_code in (200, 201, 409), r.text
    r = admin.post("/api/work-orders", json={"title": "Inspect valve chamber", "zone": "Kashmere Gate", "employee_id": "emp-7001", "priority": "High"})
    assert r.status_code == 201, r.text
    wo = r.json()["id"]
    assert admin.post("/api/work-orders", json={"title": "Bad", "zone": "x", "employee_id": "EMP-9999"}).status_code == 422

    worker = TestClient(app)
    assert _sign_in(worker, "EMP-7001", "Temp#Pass2026x", "staff").status_code == 200
    mine = worker.get("/api/work-orders").json()
    assert [o["id"] for o in mine] == [wo]
    r = worker.patch(f"/api/work-orders/{wo}", json={"progress": 50, "status": "In progress", "report": "Valve found leaking"})
    assert r.status_code == 200 and r.json()["progress"] == 50
    assert worker.post("/api/work-orders", json={"title": "Self assign", "zone": "x", "employee_id": "EMP-7001"}).status_code == 403

    other = TestClient(app)
    assert _sign_in(other, "EMP-7002", "Temp#Pass2026x", "staff").status_code == 200
    assert other.get("/api/work-orders").json() == []
    assert other.patch(f"/api/work-orders/{wo}", json={"progress": 10}).status_code == 403
    assert TestClient(app).get("/api/work-orders").status_code == 401


def test_security_headers(client):
    r = client.get("/api/sources")
    assert r.headers["X-Content-Type-Options"] == "nosniff" and r.headers["X-Frame-Options"] == "DENY"
