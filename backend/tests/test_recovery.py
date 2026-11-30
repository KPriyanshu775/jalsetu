import re

import pytest
from fastapi.testclient import TestClient

from app import recovery
from app.main import app


@pytest.fixture(scope="module", autouse=True)
def client():
    with TestClient(app) as c:
        yield c


def test_forgot_and_reset(monkeypatch):
    sent = []
    monkeypatch.setattr(recovery, "send_mail", lambda to, subject, body: sent.append((to, body)))
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"name": "Ravi Kumar", "user_id": "ravi.kumar", "password": "Monsoon#2026", "email": "Ravi@Example.com"})
    assert r.status_code == 201 and r.json()["hasEmail"] is True
    assert c.post("/api/auth/register", json={"name": "Bad Mail", "user_id": "bad.mail", "password": "Monsoon#2026", "email": "nope"}).status_code == 422

    anon = TestClient(app)
    ok = anon.post("/api/auth/forgot", json={"identifier": "ravi.kumar"})
    unknown = anon.post("/api/auth/forgot", json={"identifier": "nobody.here"})
    assert ok.status_code == 200 and ok.json() == unknown.json()  # same answer either way
    assert len(sent) == 1 and sent[0][0] == "ravi@example.com"
    token = re.search(r"\?reset=([\w-]+)", sent[0][1]).group(1)

    assert anon.post("/api/auth/reset", json={"token": token, "password": "short"}).status_code == 422
    assert anon.post("/api/auth/reset", json={"token": token, "password": "Newer#Pass2026"}).status_code == 200
    assert anon.post("/api/auth/reset", json={"token": token, "password": "Another#Pass2026"}).status_code == 400  # single use
    assert c.get("/api/auth/me").status_code == 401  # the old session was ended
    assert TestClient(app).post("/api/auth/login", json={"identifier": "ravi.kumar", "password": "Newer#Pass2026"}).status_code == 200
    assert anon.post("/api/auth/reset", json={"token": "x" * 40, "password": "Newer#Pass2026"}).status_code == 400
