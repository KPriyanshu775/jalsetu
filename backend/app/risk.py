"""Segment calculations from the patent: Eqs. (1)-(8) and the age-weighted risk level.

The same formulas are implemented in the browser (frontend/src/sim/segments.ts); keep both in step.
"""

# Weights of the four inputs of the risk score (sum to 1).
WEIGHTS = {"flow": 0.45, "pressure": 0.20, "age": 0.20, "reports": 0.15}
FLOW_FULL = 0.10      # a corrected loss of 10 % of the inlet flow counts as full flow evidence
PRESSURE_FULL = 0.5   # a sustained fall of 0.5 bar below baseline counts as full pressure evidence
AGE_FULL = 60.0       # years at which age contributes fully
REPORTS_FULL = 5      # citizen reports at the same location that count as full


def clip01(x: float) -> float:
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def flow_lpm(pulses_per_s: float, k_pulses_per_litre: float) -> float:
    """Eq. (1): Q = (f / K) * 60  [L/min]."""
    return pulses_per_s / k_pulses_per_litre * 60.0


def pressure_from_voltage(v: float, v_min: float, v_max: float, p_min: float, p_max: float) -> float:
    """Eq. (2): straight-line map from sensor voltage to pressure."""
    return p_min + (v - v_min) * (p_max - p_min) / (v_max - v_min)


def imbalance(q_in: float, q_out: float) -> float:
    """Eq. (3): dQ = Q_in - Q_out."""
    return q_in - q_out


def corrected_imbalance(q_in: float, q_out: float, dq_base: float) -> float:
    """Eq. (4): dQ_c = dQ - dQ_base."""
    return imbalance(q_in, q_out) - dq_base


def pressure_change(p_now: float, p_base: float) -> float:
    """Eq. (5): dP = P(t) - P_base."""
    return p_now - p_base


def precision_recall_f1(tp: int, fp: int, fn: int) -> tuple[float, float, float]:
    """Eqs. (6)-(8)."""
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f = 2 * p * r / (p + r) if p + r else 0.0
    return p, r, f


def risk(dq_c: float, q_in: float, dp: float, age_years: float, reports: int) -> dict:
    s_flow = clip01((dq_c / q_in) / FLOW_FULL) if q_in > 0 else 0.0
    s_pressure = clip01(-dp / PRESSURE_FULL)
    s_age = clip01(age_years / AGE_FULL)
    s_reports = clip01(reports / REPORTS_FULL)
    score = 100 * (WEIGHTS["flow"] * s_flow + WEIGHTS["pressure"] * s_pressure + WEIGHTS["age"] * s_age + WEIGHTS["reports"] * s_reports)
    level = "Low" if score < 25 else "Moderate" if score < 50 else "High" if score < 75 else "Critical"
    if s_flow >= 1 and level in ("Low", "Moderate"):
        level = "High"  # a clear measured loss is never shown as low or moderate
    return {"score": round(score, 1), "level": level, "parts": {"flow": round(s_flow, 3), "pressure": round(s_pressure, 3), "age": round(s_age, 3), "reports": round(s_reports, 3)}}
