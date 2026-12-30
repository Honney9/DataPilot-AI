"""What-if simulation on top of a trained model."""

import numpy as np

from app.services.ml.automl import default_row, predict_rows
from app.utils import round_sig


def _score(bundle: dict, result: dict, target_class: str | None) -> float:
    if bundle["task"] == "regression":
        return float(result["prediction"])
    probs = result.get("probabilities") or {}
    if target_class and target_class in probs:
        return float(probs[target_class])
    return float(result.get("confidence") or 0.0)


def simulate(bundle: dict, scenario: dict, target_class: str | None = None, drivers: int = 5, points: int = 15) -> dict:
    """Score a scenario and build sensitivity curves for the most important features."""
    schema = {f["name"]: f for f in bundle["schema"]}
    target_class = target_class or bundle.get("positive_class")
    if bundle["task"] == "classification" and not target_class and bundle.get("classes"):
        target_class = bundle["classes"][0]

    baseline_row = default_row(bundle["schema"])
    row = {**baseline_row, **{k: v for k, v in scenario.items() if k in schema and v not in (None, "")}}
    baseline, current = predict_rows(bundle, [baseline_row, row])

    top = [i["feature"] for i in bundle.get("importance", []) if i["feature"] in schema][:drivers]
    curves = []
    for name in top:
        f = schema[name]
        if f["type"] == "numeric":
            lo, hi = f.get("p5", f["min"]), f.get("p95", f["max"])
            if lo is None or hi is None or lo == hi:
                lo, hi = f["min"], f["max"]
            grid = np.linspace(float(lo), float(hi), points)
            if f.get("integer"):
                grid = np.unique(np.round(grid))
            values = [float(v) for v in grid]
        elif f["type"] == "categorical":
            values = f.get("options", [])[:12]
        else:
            continue
        if not values:
            continue
        results = predict_rows(bundle, [{**row, name: v} for v in values])
        curve = [{"value": v if isinstance(v, str) else round_sig(v), "score": round_sig(_score(bundle, r, target_class), 5)} for v, r in zip(values, results)]
        scores = [c["score"] for c in curve]
        curves.append(
            {
                "feature": name,
                "type": f["type"],
                "current": row.get(name),
                "points": curve,
                "impact": round_sig(max(scores) - min(scores), 4),
            }
        )
    curves.sort(key=lambda c: -(c["impact"] or 0))

    return {
        "task": bundle["task"],
        "target": bundle["target"],
        "target_class": target_class if bundle["task"] == "classification" else None,
        "scenario": row,
        "baseline": {**baseline, "score": round_sig(_score(bundle, baseline, target_class), 5)},
        "result": {**current, "score": round_sig(_score(bundle, current, target_class), 5)},
        "sensitivity": curves,
    }
