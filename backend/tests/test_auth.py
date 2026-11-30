import pytest
from fastapi.testclient import TestClient

from app import auth
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def fresh(client):
    c = TestClient(app)
    c.cookies.clear()
    return c


def login(c, ident, pw, portal=None):
    body = {"identifier": ident, "password": pw}
    if portal:
        body["portal"] = portal
    return c.post("/api/auth/login", json=body)


def test_requires_session(client):
    assert fresh(client).get("/api/auth/me").status_code == 401
    assert fresh(client).get("/api/admin/users").status_code == 401


def test_signup_creates_citizen_only_and_logs_in(client):
    c = fresh(client)
    r = c.post("/api/auth/register", json={"name": "Asha Verma", "user_id": "Asha.Verma", "password": "Monsoon#2026"})
    assert r.status_code == 201 and r.json()["role"] == "citizen" and r.json()["id"] == "asha.verma"
    assert c.get("/api/auth/me").json()["name"] == "Asha Verma"
    assert c.get("/api/admin/users").status_code == 403  # a citizen can never reach admin routes
    assert "pw_hash" not in r.text and "Monsoon" not in r.text


def test_signup_cannot_choose_a_role(client):
    c = fresh(client)
    r = c.post("/api/auth/register", json={"name": "Mallory", "user_id": "mallory99", "password": "Monsoon#2026", "role": "admin"})
    assert r.status_code == 201 and r.json()["role"] == "citizen"


def test_signup_validation(client):
    c = fresh(client)
    assert c.post("/api/auth/register", json={"name": "A B", "user_id": "a b", "password": "Monsoon#2026"}).status_code == 422
    assert c.post("/api/auth/register", json={"name": "A B", "user_id": "weakuser", "password": "short1"}).status_code == 422
    assert c.post("/api/auth/register", json={"name": "A B", "user_id": "weakuser", "password": "alllettersonly"}).status_code == 422
    assert c.post("/api/auth/register", json={"name": "Asha V", "user_id": "asha.verma", "password": "Monsoon#2026"}).status_code == 409


def test_wrong_password_and_unknown_id_look_the_same(client):
    c = fresh(client)
    a = login(c, "asha.verma", "wrong-pass-1")
    b = login(c, "nobody.here", "wrong-pass-1")
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


def test_portal_tabs_check_the_real_role(client):
    c = fresh(client)
    assert login(c, "asha.verma", "Monsoon#2026", "admin").status_code == 403
    assert login(c, "asha.verma", "Monsoon#2026", "staff").status_code == 403
    assert login(c, "asha.verma", "Monsoon#2026", "public").status_code == 200
    c2 = fresh(client)
    assert login(c2, "adm-0001", "Boot#Admin2026", "public").status_code == 403
    assert login(c2, "adm-0001", "Boot#Admin2026", "admin").status_code == 200


def test_admin_creates_staff_and_staff_cannot_use_admin_routes(client):
    admin = fresh(client)
    login(admin, "ADM-0001", "Boot#Admin2026", "admin")
    r = admin.post("/api/admin/users", json={"name": "Ravi Kumar", "role": "field", "password": "Pipeline#7731"})
    assert r.status_code == 201 and r.json()["id"] == "EMP-0001" and r.json()["mustChange"] is True
    assert admin.post("/api/admin/users", json={"name": "Sunita Rao", "role": "supervisor", "password": "Pipeline#7732"}).json()["id"] == "SUP-0001"
    assert admin.post("/api/admin/users", json={"name": "X Y", "role": "citizen", "password": "Pipeline#7733"}).status_code == 422
    staff = fresh(client)
    assert login(staff, "emp-0001", "Pipeline#7731", "staff").status_code == 200
    assert staff.get("/api/admin/users").status_code == 403
    assert staff.post("/api/admin/users", json={"name": "Evil", "role": "admin", "password": "Pipeline#7734"}).status_code == 403


def test_change_password_signs_out_other_sessions(client):
    a, b = fresh(client), fresh(client)
    login(a, "EMP-0001", "Pipeline#7731", "staff")
    login(b, "EMP-0001", "Pipeline#7731", "staff")
    assert a.post("/api/auth/change-password", json={"current": "bad", "new": "Newpass#9911"}).status_code == 403
    assert a.post("/api/auth/change-password", json={"current": "Pipeline#7731", "new": "Newpass#9911"}).json()["mustChange"] is False
    assert a.get("/api/auth/me").status_code == 200
    assert b.get("/api/auth/me").status_code == 401
    assert login(fresh(client), "EMP-0001", "Pipeline#7731").status_code == 401


def test_disable_blocks_login_and_existing_session(client):
    admin = fresh(client)
    login(admin, "ADM-0001", "Boot#Admin2026")
    victim = fresh(client)
    login(victim, "SUP-0001", "Pipeline#7732")
    assert admin.post("/api/admin/users/disable", json={"id": "SUP-0001", "disabled": True}).status_code == 200
    assert victim.get("/api/auth/me").status_code == 401
    assert login(fresh(client), "SUP-0001", "Pipeline#7732").status_code == 403
    assert admin.post("/api/admin/users/disable", json={"id": "ADM-0001", "disabled": True}).status_code == 422
    admin.post("/api/admin/users/disable", json={"id": "SUP-0001", "disabled": False})
    assert login(fresh(client), "SUP-0001", "Pipeline#7732").status_code == 200


def test_lockout_after_repeated_failures_then_admin_reset(client):
    admin = fresh(client)
    login(admin, "ADM-0001", "Boot#Admin2026")
    c = fresh(client)
    for _ in range(auth.MAX_ATTEMPTS):
        assert login(c, "asha.verma", "wrong-pass-2").status_code == 401
    assert login(c, "asha.verma", "Monsoon#2026").status_code == 423  # even the right password is refused while locked
    assert admin.post("/api/admin/users/reset-password", json={"id": "asha.verma", "password": "Reset#Pass4455"}).status_code == 200
    assert login(fresh(client), "asha.verma", "Reset#Pass4455").status_code == 200


def test_logout_and_audit(client):
    admin = fresh(client)
    login(admin, "ADM-0001", "Boot#Admin2026")
    c = fresh(client)
    login(c, "asha.verma", "Reset#Pass4455")
    assert c.post("/api/auth/logout").status_code == 200
    assert c.get("/api/auth/me").status_code == 401
    events = {e["event"] for e in admin.get("/api/admin/audit").json()}
    assert {"Signed in", "Signed out", "Failed attempt", "Locked", "Account created", "Account changed"} <= events


def test_tampered_cookie_is_rejected(client):
    c = fresh(client)
    c.cookies.set("jalsetu_session", "forged.value.here")
    assert c.get("/api/auth/me").status_code == 401


def test_staff_list_for_supervisors_only(client):
    sup = fresh(client)
    login(sup, "SUP-0001", "Pipeline#7732")
    assert [u["id"] for u in sup.get("/api/staff").json()] == ["EMP-0001"]
    emp = fresh(client)
    login(emp, "EMP-0001", "Newpass#9911")
    assert emp.get("/api/staff").status_code == 403
    assert fresh(client).get("/api/staff").status_code == 401




def test_citizen_user_id_rules(client):
    c = fresh(client)
    assert c.post("/api/auth/register", json={"name": "Imposter", "user_id": "EMP-0001", "password": "Monsoon#2026"}).status_code == 422  # cannot look like a staff ID
    assert c.post("/api/auth/register", json={"name": "Short Id", "user_id": "ab", "password": "Monsoon#2026"}).status_code == 422
    assert c.post("/api/auth/register", json={"name": "Has Space", "user_id": "has space", "password": "Monsoon#2026"}).status_code == 422
    assert c.post("/api/auth/register", json={"name": "Contains Id", "user_id": "ravi.kumar", "password": "ravi.kumar#9"}).status_code == 422  # password holds the ID
    assert c.post("/api/auth/google", json={"credential": "x" * 30}).status_code in (404, 405)  # Google sign-in is gone
