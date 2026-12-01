import os
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from app import risk
from tests.test_auth import login

os.environ["DEVICE_API_KEY"] = "test-device-key"
KEY = {"X-Device-Key": "test-device-key"}
NOW = datetime.now(timezone.utc) - timedelta(minutes=10)


def rd(seq, pos, flow, pres, seg="SEG-T1", dev="ESP-T1"):
    return {"device_id": dev, "segment_id": seg, "position": pos, "seq": seq, "ts": (NOW + timedelta(seconds=seq)).isoformat(), "flow_lpm": flow, "pressure_bar": pres}


def admin():
    c = TestClient(app)
    assert login(c, "ADM-0001", "Boot#Admin2026").status_code == 200
    return c


def test_equations():
    assert abs(risk.flow_lpm(75, 450) - 10.0) < 1e-9          # 75 pulses/s at 450 pulses/L -> 10 L/min
    assert abs(risk.pressure_from_voltage(2.5, 0.5, 4.5, 0, 10) - 5.0) < 1e-9
    assert risk.corrected_imbalance(10.0, 9.2, 0.3) == risk.imbalance(10.0, 9.2) - 0.3
    p, r, f = risk.precision_recall_f1(897, 103, 746)
    assert round(p, 3) == 0.897 and round(r, 3) == 0.546 and round(f, 3) == 0.679


def test_risk_levels():
    assert risk.risk(0, 10, 0, 2, 0)["level"] == "Low"
    assert risk.risk(1.5, 10, -0.6, 55, 4)["level"] == "Critical"
    assert risk.risk(1.2, 10, 0, 0, 0)["level"] in ("High", "Critical")  # a clear loss is never low


def test_intake_needs_key_and_known_segment():
    c = TestClient(app)
    assert c.post("/api/sensors/readings", json={"readings": [rd(1, "inlet", 10, 3)]}).status_code == 401
    assert c.post("/api/sensors/readings", json={"readings": [rd(1, "inlet", 10, 3)]}, headers={"X-Device-Key": "wrong"}).status_code == 401
    r = c.post("/api/sensors/readings", json={"readings": [rd(1, "inlet", 10, 3, seg="NOPE")]}, headers=KEY)
    assert r.json()["rejected"][0]["reason"] == "unknown segment"


def test_full_flow_baseline_missing_and_risk():
    a = admin()
    assert a.post("/api/sensors/segments", json={"id": "SEG-T1", "name": "Test loop", "age_years": 40, "reports": 2}).status_code == 200
    c = TestClient(app)
    # baseline period: outlet reads 0.3 L/min lower than inlet (sensor difference), pressure 3.0 bar
    base = [rd(i, "inlet" if i % 2 == 0 else "outlet", 10.0 if i % 2 == 0 else 9.7, 3.0) for i in range(0, 10)]
    out = c.post("/api/sensors/readings", json={"readings": base}, headers=KEY).json()
    assert out["accepted"] == 10 and out["duplicates"] == 0
    again = c.post("/api/sensors/readings", json={"readings": base[:3]}, headers=KEY).json()
    assert again["duplicates"] == 3 and again["accepted"] == 0
    bad = c.post("/api/sensors/readings", json={"readings": [rd(99, "inlet", 9000, 3)]}, headers=KEY).json()
    assert "flow" in bad["rejected"][0]["reason"]
    b = a.post("/api/sensors/segments/SEG-T1/baseline?samples=10").json()
    assert abs(b["dq_base"] - 0.3) < 1e-6
    assert TestClient(app).post("/api/sensors/segments/SEG-T1/baseline").status_code == 401  # admin only
    # leak: skip seq 10-11 (missing), outlet loses 1.5 L/min extra and pressure drops
    leak = [rd(12, "inlet", 10.0, 2.4), rd(13, "outlet", 8.2, 2.4)]
    assert c.post("/api/sensors/readings", json={"readings": leak}, headers=KEY).json()["accepted"] == 2
    seg = [s for s in c.get("/api/sensors/segments").json() if s["id"] == "SEG-T1"][0]
    assert seg["missing_readings"] == 2
    assert abs(seg["dq_c"] - 1.5) < 1e-6 and seg["dp"] < -0.5
    assert seg["risk"]["level"] in ("High", "Critical") and seg["source"] == "sensor"


def test_segment_import_csv_and_geojson():
    with TestClient(app) as _:
        a = admin()
        csv_text = "id,name,age_years,material,reports\nIMP-1,Ring main A,42,CI,1\nIMP-2,Branch B,8,HDPE,0\nbad id!,Oops,5,DI,0\nIMP-3,Old line,999,CI,0\n"
        r = a.post("/api/sensors/segments/import", json={"format": "csv", "content": csv_text})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["created"] == 2 and body["error_count"] == 2
        gj = '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":null,"properties":{"id":"IMP-1","name":"Ring main A (renamed)","age_years":43,"material":"CI","reports":2}}]}'
        r = a.post("/api/sensors/segments/import", json={"format": "geojson", "content": gj})
        assert r.json()["updated"] == 1 and r.json()["created"] == 0
        assert a.post("/api/sensors/segments/import", json={"format": "geojson", "content": "not json"}).status_code == 422
        assert TestClient(app).post("/api/sensors/segments/import", json={"format": "csv", "content": csv_text}).status_code == 401
        assert any(s["id"] == "IMP-1" and s["name"].endswith("(renamed)") for s in a.get("/api/sensors/segments").json())


def test_segment_import_epanet_inp():
    inp = """[JUNCTIONS]
J1 10
[PIPES]
;ID Node1 Node2 Length Diameter Roughness MinorLoss Status
INP-1 J1 J2 350.5 300 130 0 Open
INP-2 J2 J3 120 200 130 0 Open
[TAGS]
LINK INP-1 CI
[END]
"""
    with TestClient(app) as _:
        a = admin()
        r = a.post("/api/sensors/segments/import", json={"format": "inp", "content": inp})
        assert r.status_code == 200, r.text
        assert r.json()["created"] == 2 and r.json()["error_count"] == 0
        seg = [s for s in a.get("/api/sensors/segments").json() if s["id"] == "INP-1"][0]
        assert seg["material"] == "CI" and "350.5 m" in seg["name"]
