"""Sensor path from the patent: validate, store and evaluate segment readings.

ESP32 nodes POST readings (device id, segment id, inlet/outlet, sequence number, timestamp, flow in L/min, pressure in bar)
with the shared key in X-Device-Key. Every stored reading keeps its source tag, so a reviewer can tell a measured value
from a simulated one, and gaps in the sequence numbers are reported as missing readings.
"""
import csv
import io
import json
import re
import hmac
import os
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import risk
from app.auth import get_db, require_admin
from app.auth_db import Reading, Segment, User

router = APIRouter(prefix="/api/sensors", tags=["sensors"])
MAX_BATCH = 200


class ReadingIn(BaseModel):
    device_id: str = Field(min_length=1, max_length=60)
    segment_id: str = Field(min_length=1, max_length=40)
    position: Literal["inlet", "outlet"]
    seq: int = Field(ge=0)
    ts: datetime
    flow_lpm: float
    pressure_bar: float
    flow_unit: Literal["L/min"] = "L/min"
    pressure_unit: Literal["bar"] = "bar"
    source: Literal["sensor", "simulated"] = "sensor"


class BatchIn(BaseModel):
    readings: list[ReadingIn] = Field(min_length=1)


class SegmentIn(BaseModel):
    id: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(default="", max_length=160)
    age_years: float = Field(ge=0, le=300)
    material: str = Field(default="", max_length=60)
    reports: int = Field(default=0, ge=0, le=1000)


def device_key_ok(key: str | None) -> None:
    expected = os.getenv("DEVICE_API_KEY")
    if not expected:
        raise HTTPException(503, "Sensor intake is not configured. Set DEVICE_API_KEY on the server.")
    if not key or not hmac.compare_digest(key, expected):
        raise HTTPException(401, "Invalid device key.")


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _bad(r: ReadingIn) -> str | None:
    if not (0 <= r.flow_lpm <= 5000):
        return "flow outside 0 to 5000 L/min"
    if not (-1 <= r.pressure_bar <= 25):
        return "pressure outside -1 to 25 bar"
    if _aware(r.ts) > datetime.now(timezone.utc).replace(microsecond=0) + timedelta(minutes=5):
        return "timestamp is in the future"
    return None


@router.post("/readings")
def ingest(body: BatchIn, x_device_key: str | None = Header(default=None), db: Session = Depends(get_db)):
    device_key_ok(x_device_key)
    if len(body.readings) > MAX_BATCH:
        raise HTTPException(413, f"At most {MAX_BATCH} readings per request.")
    known = {s for s in db.scalars(select(Segment.id))}
    accepted = duplicates = 0
    rejected: list[dict] = []
    for i, r in enumerate(body.readings):
        if r.segment_id not in known:
            rejected.append({"index": i, "reason": "unknown segment"}); continue
        why = _bad(r)
        if why:
            rejected.append({"index": i, "reason": why}); continue
        if db.scalar(select(Reading.id).where(Reading.device_id == r.device_id, Reading.seq == r.seq)):
            duplicates += 1; continue
        db.add(Reading(segment_id=r.segment_id, device_id=r.device_id, position=r.position, seq=r.seq, ts=_aware(r.ts),
                       flow_lpm=r.flow_lpm, pressure_bar=r.pressure_bar, source=r.source))
        accepted += 1
        db.flush()
    db.commit()
    return {"accepted": accepted, "duplicates": duplicates, "rejected": rejected}


@router.post("/segments")
def upsert_segment(body: SegmentIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    seg = db.get(Segment, body.id) or Segment(id=body.id)
    seg.name, seg.age_years, seg.material, seg.reports = body.name, body.age_years, body.material, body.reports
    db.add(seg); db.commit()
    return {"id": seg.id}


class ImportIn(BaseModel):
    format: Literal["csv", "geojson", "inp"]
    content: str = Field(max_length=2_000_000)


def _rows_from_inp(text: str) -> list[dict]:
    """Read pipes from an EPANET .inp file. [PIPES] gives id, end nodes, length and diameter; a [TAGS] LINK entry, if any,
    is used as the material. Pipe age is not part of the format, so it stays 0 until an admin edits or re-imports it."""
    section, pipes, tags = "", [], {}
    for line in text.splitlines():
        line = line.split(";", 1)[0].strip()
        if not line:
            continue
        if line.startswith("["):
            section = line.strip("[]").upper(); continue
        parts = line.split()
        if section == "PIPES" and len(parts) >= 5:
            pipes.append(parts)
        elif section == "TAGS" and len(parts) >= 3 and parts[0].upper() == "LINK":
            tags[parts[1]] = parts[2]
    rows = []
    for p in pipes:
        try:
            length, dia = float(p[3]), float(p[4])
        except ValueError:
            rows.append({"id": p[0], "age_years": "x"}); continue
        rows.append({"id": p[0], "name": f"{p[1]} to {p[2]} · {length:g} m · DN {dia:g}", "age_years": 0, "material": tags.get(p[0], ""), "reports": 0})
    return rows


def _rows_from(body: ImportIn) -> list[dict]:
    if body.format == "inp":
        return _rows_from_inp(body.content)
    if body.format == "csv":
        return [dict(r) for r in csv.DictReader(io.StringIO(body.content))]
    try:
        data = json.loads(body.content)
    except ValueError:
        raise HTTPException(422, "The file is not valid JSON.")
    feats = data.get("features") if isinstance(data, dict) else None
    if not isinstance(feats, list):
        raise HTTPException(422, "Expected a GeoJSON FeatureCollection.")
    return [dict(f.get("properties") or {}) for f in feats if isinstance(f, dict)]


@router.post("/segments/import")
def import_segments(body: ImportIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Create or update many segments from a CSV (id,name,age_years,material,reports) or GeoJSON properties."""
    rows = _rows_from(body)
    if not rows:
        raise HTTPException(422, "The file has no rows.")
    if len(rows) > 5000:
        raise HTTPException(413, "At most 5000 segments per import.")
    created = updated = 0
    errors: list[dict] = []
    for i, row in enumerate(rows, start=1):
        row = {str(k).strip().lower(): v for k, v in row.items() if k}
        try:
            seg_id = str(row.get("id") or row.get("segment_id") or "").strip()
            if not re.fullmatch(r"[A-Za-z0-9._-]{2,40}", seg_id):
                raise ValueError("id must be 2 to 40 letters, digits, dots, dashes or underscores")
            age = float(row.get("age_years") or row.get("age") or 0)
            reports = int(float(row.get("reports") or 0))
            if not (0 <= age <= 300) or not (0 <= reports <= 10000):
                raise ValueError("age_years must be 0 to 300 and reports 0 to 10000")
        except (ValueError, TypeError) as e:
            errors.append({"row": i, "reason": str(e)}); continue
        seg = db.get(Segment, seg_id)
        created, updated = (created, updated + 1) if seg else (created + 1, updated)
        seg = seg or Segment(id=seg_id)
        seg.name, seg.age_years, seg.material, seg.reports = str(row.get("name") or "")[:160], age, str(row.get("material") or "")[:60], reports
        db.add(seg)
    db.commit()
    return {"created": created, "updated": updated, "errors": errors[:50], "error_count": len(errors)}


def _latest(db: Session, segment_id: str, position: str) -> Reading | None:
    return db.scalar(select(Reading).where(Reading.segment_id == segment_id, Reading.position == position).order_by(Reading.ts.desc(), Reading.id.desc()).limit(1))


def _missing(db: Session, segment_id: str) -> int:
    total = 0
    for dev in db.scalars(select(Reading.device_id).where(Reading.segment_id == segment_id).distinct()):
        lo, hi, n = db.execute(select(func.min(Reading.seq), func.max(Reading.seq), func.count()).where(Reading.device_id == dev)).one()
        total += (hi - lo + 1) - n
    return total


def segment_status(db: Session, seg: Segment) -> dict:
    a, b = _latest(db, seg.id, "inlet"), _latest(db, seg.id, "outlet")
    out: dict = {"id": seg.id, "name": seg.name, "age_years": seg.age_years, "material": seg.material, "reports": seg.reports,
                 "baseline_set": seg.dq_base is not None, "missing_readings": _missing(db, seg.id), "inlet": None, "outlet": None}
    for key, rd in (("inlet", a), ("outlet", b)):
        if rd:
            out[key] = {"flow_lpm": rd.flow_lpm, "pressure_bar": rd.pressure_bar, "ts": _aware(rd.ts).isoformat(), "seq": rd.seq, "device_id": rd.device_id, "source": rd.source}
    if a and b:
        out["dq"] = round(risk.imbalance(a.flow_lpm, b.flow_lpm), 3)
        base = seg.dq_base if seg.dq_base is not None else 0.0
        out["dq_c"] = round(risk.corrected_imbalance(a.flow_lpm, b.flow_lpm, base), 3)
        p_now = (a.pressure_bar + b.pressure_bar) / 2
        out["dp"] = round(risk.pressure_change(p_now, seg.p_base if seg.p_base is not None else p_now), 3)
        out["risk"] = risk.risk(out["dq_c"], a.flow_lpm, out["dp"], seg.age_years, seg.reports)
        out["source"] = "sensor" if a.source == "sensor" and b.source == "sensor" else "simulated"
    return out


@router.get("/segments")
def list_segments(db: Session = Depends(get_db)):
    return [segment_status(db, s) for s in db.scalars(select(Segment).order_by(Segment.id))]


@router.post("/segments/{segment_id}/baseline")
def set_baseline(segment_id: str, samples: int = 20, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Store the segment's baseline from its latest paired readings, taken under a known no-leak condition."""
    seg = db.get(Segment, segment_id)
    if not seg:
        raise HTTPException(404, "Unknown segment.")
    samples = max(2, min(samples, 500))
    rows = {p: list(db.scalars(select(Reading).where(Reading.segment_id == segment_id, Reading.position == p).order_by(Reading.ts.desc(), Reading.id.desc()).limit(samples))) for p in ("inlet", "outlet")}
    n = min(len(rows["inlet"]), len(rows["outlet"]))
    if n < 2:
        raise HTTPException(409, "Need at least 2 readings at both ends.")
    dq = sum(rows["inlet"][i].flow_lpm - rows["outlet"][i].flow_lpm for i in range(n)) / n
    p = sum((rows["inlet"][i].pressure_bar + rows["outlet"][i].pressure_bar) / 2 for i in range(n)) / n
    seg.dq_base, seg.p_base = round(dq, 4), round(p, 4)
    db.commit()
    return {"id": seg.id, "dq_base": seg.dq_base, "p_base": seg.p_base, "pairs_used": n}
