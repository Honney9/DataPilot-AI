"""Time-series forecasting with automatic model selection via backtesting."""

import warnings

import numpy as np
import pandas as pd

from app.services.insights import drop_partial_last, pick_freq
from app.services.profiling import try_datetime
from app.utils import round_sig

FREQS = {"D": 7, "W": 52, "MS": 12, "QS": 4}
FREQ_NAMES = {"D": "day", "W": "week", "MS": "month", "QS": "quarter"}
MIN_POINTS = 8


class ForecastError(ValueError):
    pass


def build_series(df: pd.DataFrame, date_col: str, value_col: str | None, agg: str, freq: str) -> pd.Series:
    if date_col not in df.columns:
        raise ForecastError(f"Unknown date column '{date_col}'")
    d = df.copy()
    d[date_col] = try_datetime(d[date_col])
    d = d.dropna(subset=[date_col])
    if d.empty:
        raise ForecastError(f"'{date_col}' has no valid dates")
    if freq == "auto":
        freq = pick_freq(d[date_col])
        if freq not in FREQS:
            freq = "MS"
    if freq not in FREQS:
        raise ForecastError("Frequency must be one of auto, D, W, MS, QS")

    idx = d.set_index(date_col).sort_index()
    if agg == "count" or not value_col:
        s = idx.resample(freq).size().astype(float)
    else:
        if value_col not in d.columns:
            raise ForecastError(f"Unknown value column '{value_col}'")
        v = pd.to_numeric(idx[value_col], errors="coerce")
        s = getattr(v.resample(freq), agg)()
    s = s.astype(float)
    s = s.fillna(0.0) if agg in {"sum", "count"} else s.interpolate(limit_direction="both")
    s, dropped = drop_partial_last(s, d[date_col].max(), freq)
    s.attrs["freq"] = freq
    s.attrs["dropped_partial"] = dropped
    return s


def _fit_predict(name: str, train: pd.Series, steps: int, m: int) -> tuple[np.ndarray, np.ndarray]:
    """Returns (forecast, in-sample fitted values)."""
    y = train.values.astype(float)
    if name == "Holt-Winters":
        from statsmodels.tsa.holtwinters import ExponentialSmoothing

        seasonal = "add" if m and len(y) >= 2 * m + 2 else None
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            model = ExponentialSmoothing(
                y, trend="add", damped_trend=True, seasonal=seasonal, seasonal_periods=m if seasonal else None,
                initialization_method="estimated",
            ).fit(optimized=True)
        return np.asarray(model.forecast(steps)), np.asarray(model.fittedvalues)
    if name == "Linear trend":
        x = np.arange(len(y))
        coef = np.polyfit(x, y, 1)
        fitted = np.polyval(coef, x)
        resid_season = np.zeros(m) if m else None
        if m and len(y) >= 2 * m:
            r = y - fitted
            resid_season = np.array([r[i::m].mean() for i in range(m)])
            fitted = fitted + np.array([resid_season[i % m] for i in range(len(y))])
        fx = np.arange(len(y), len(y) + steps)
        fc = np.polyval(coef, fx)
        if resid_season is not None and m and len(y) >= 2 * m:
            fc = fc + np.array([resid_season[i % m] for i in fx])
        return fc, fitted
    # Seasonal naive / moving average
    if m and len(y) >= m:
        fc = np.array([y[len(y) - m + (i % m)] for i in range(steps)])
        fitted = np.concatenate([y[:m], y[:-m]])
    else:
        window = min(len(y), 4)
        fc = np.full(steps, y[-window:].mean())
        fitted = pd.Series(y).rolling(window, min_periods=1).mean().shift(1).bfill().values
    return fc, fitted


METHODS = ["Holt-Winters", "Linear trend", "Seasonal naive"]


def forecast(df: pd.DataFrame, date_col: str, value_col: str | None, agg: str = "sum", freq: str = "auto", horizon: int = 12) -> dict:
    if agg not in {"sum", "mean", "count", "median", "max", "min"}:
        raise ForecastError("Unsupported aggregation")
    horizon = int(max(1, min(horizon, 365)))
    s = build_series(df, date_col, value_col, agg, freq)
    freq = s.attrs["freq"]
    if len(s) < MIN_POINTS:
        raise ForecastError(
            f"Only {len(s)} {FREQ_NAMES[freq]}s of history — need at least {MIN_POINTS}. Try a shorter frequency (e.g. weekly)."
        )
    m = FREQS[freq] if len(s) >= 2 * FREQS[freq] else 0

    # Backtest each method on a holdout of the most recent periods.
    test_n = max(2, min(horizon, len(s) // 4))
    train, test = s.iloc[:-test_n], s.iloc[-test_n:]
    m_bt = m if len(train) >= 2 * m else 0
    backtests = []
    for name in METHODS:
        try:
            fc, _ = _fit_predict(name, train, test_n, m_bt)
            err = test.values - fc
            mae = float(np.mean(np.abs(err)))
            nz = test.values != 0
            mape = float(np.mean(np.abs(err[nz] / test.values[nz])) * 100) if nz.any() else None
            backtests.append({"method": name, "mae": mae, "mape": mape, "predicted": fc.tolist()})
        except Exception as exc:
            backtests.append({"method": name, "mae": None, "mape": None, "error": str(exc)[:200]})
    valid = [b for b in backtests if b["mae"] is not None and np.isfinite(b["mae"])]
    if not valid:
        raise ForecastError("Could not fit a forecasting model to this series.")
    best = min(valid, key=lambda b: b["mae"])

    fc, fitted = _fit_predict(best["method"], s, horizon, m)
    resid = s.values - fitted[: len(s)]
    sigma = float(np.nanstd(resid[-max(len(resid) // 2, 4):])) or float(np.nanstd(s.values)) * 0.1
    nonneg = bool((s.values >= 0).all())

    future_idx = pd.date_range(s.index[-1], periods=horizon + 1, freq=freq)[1:]
    points = []
    for i, (ts, v) in enumerate(zip(future_idx, fc)):
        width = 1.96 * sigma * np.sqrt(1 + i * 0.25)
        lo, hi = v - width, v + width
        if nonneg:
            v, lo = max(v, 0.0), max(lo, 0.0)
        points.append({"date": ts.date().isoformat(), "value": round_sig(float(v), 6), "lower": round_sig(float(lo), 6), "upper": round_sig(float(hi), 6)})

    history = [{"date": ts.date().isoformat(), "value": round_sig(float(v), 6)} for ts, v in s.items()]
    backtest_series = [
        {"date": ts.date().isoformat(), "actual": round_sig(float(a), 6), "predicted": round_sig(float(p), 6)}
        for ts, a, p in zip(test.index, test.values, best["predicted"])
    ]

    total_fc = float(sum(p["value"] for p in points))
    recent = float(s.iloc[-horizon:].sum()) if len(s) >= horizon else None
    summary = {
        "period": FREQ_NAMES[freq],
        "next_value": points[0]["value"],
        "last_value": history[-1]["value"],
        "next_vs_last_pct": round((points[0]["value"] - history[-1]["value"]) / abs(history[-1]["value"]) * 100, 1) if history[-1]["value"] else None,
        "total_forecast": round_sig(total_fc, 6),
        "total_previous_same_length": round_sig(recent, 6) if recent is not None else None,
        "growth_pct": round((total_fc - recent) / abs(recent) * 100, 1) if recent else None,
    }
    return {
        "freq": freq,
        "horizon": horizon,
        "method": best["method"],
        "seasonal_periods": m or None,
        "metrics": {
            "mae": round_sig(best["mae"]),
            "mape": round(best["mape"], 2) if best["mape"] is not None else None,
            "accuracy_pct": round(max(0.0, 100 - best["mape"]), 1) if best["mape"] is not None else None,
            "backtest_periods": test_n,
            "dropped_partial_period": bool(s.attrs.get("dropped_partial")),
            "candidates": [{"method": b["method"], "mae": round_sig(b["mae"]) if b["mae"] is not None else None, "mape": round(b["mape"], 2) if b.get("mape") is not None else None} for b in backtests],
        },
        "history": history,
        "forecast": points,
        "backtest": backtest_series,
        "summary": summary,
    }
