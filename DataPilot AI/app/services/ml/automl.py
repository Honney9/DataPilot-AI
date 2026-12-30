"""AutoML: train and compare scikit-learn models for a chosen target column."""

import time
import warnings
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    HistGradientBoostingClassifier,
    HistGradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import KFold, StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.utils import json_safe, round_sig

MIN_ROWS = 20
MAX_CLASSES = 25
EXCLUDED_TYPES = {"id", "text", "empty"}
POSITIVE_TOKENS = {"yes", "true", "1", "y", "t", "pass", "passed", "won", "churned", "approved", "positive", "high"}


class TrainingError(ValueError):
    pass


@dataclass
class TrainResult:
    task: str
    best_algorithm: str
    metrics: dict
    leaderboard: list
    feature_importance: list
    diagnostics: dict
    feature_schema: list
    features: list
    bundle: dict = field(repr=False)


# ---------------------------------------------------------------- preparation
def detect_task(y: pd.Series, semantic: str) -> str:
    if semantic in {"categorical", "boolean"}:
        return "classification"
    if pd.api.types.is_numeric_dtype(y):
        v = y.dropna()
        if v.nunique() <= 10 and bool((v % 1 == 0).all()):
            return "classification"
        return "regression"
    return "classification"


def _feature_schema(df: pd.DataFrame, profile_cols: dict, features: list[str]) -> list[dict]:
    schema = []
    for f in features:
        sem = profile_cols[f]["semantic_type"]
        s = df[f]
        if sem == "numeric":
            v = pd.to_numeric(s, errors="coerce").dropna()
            is_int = bool((v % 1 == 0).all()) if len(v) else False
            schema.append(
                {
                    "name": f,
                    "type": "numeric",
                    "integer": is_int,
                    "min": round_sig(float(v.min())) if len(v) else 0,
                    "max": round_sig(float(v.max())) if len(v) else 0,
                    "p5": round_sig(float(v.quantile(0.05))) if len(v) else 0,
                    "p95": round_sig(float(v.quantile(0.95))) if len(v) else 0,
                    "default": round_sig(float(v.median())) if len(v) else 0,
                }
            )
        elif sem == "datetime":
            d = pd.to_datetime(s, errors="coerce").dropna()
            schema.append(
                {
                    "name": f,
                    "type": "datetime",
                    "min": d.min().date().isoformat() if len(d) else None,
                    "max": d.max().date().isoformat() if len(d) else None,
                    "default": d.median().date().isoformat() if len(d) else None,
                }
            )
        else:
            counts = s.dropna().astype(str).value_counts()
            schema.append(
                {
                    "name": f,
                    "type": "categorical",
                    "options": counts.head(50).index.tolist(),
                    "default": counts.index[0] if len(counts) else "",
                }
            )
    return schema


def prepare_X(df: pd.DataFrame, schema: list[dict]) -> pd.DataFrame:
    """Turn raw feature columns into model-ready columns (datetime -> parts, categoricals -> str)."""
    out = pd.DataFrame(index=df.index)
    for f in schema:
        name = f["name"]
        s = df[name] if name in df.columns else pd.Series([None] * len(df), index=df.index)
        if f["type"] == "numeric":
            out[name] = pd.to_numeric(s, errors="coerce")
        elif f["type"] == "datetime":
            d = pd.to_datetime(s, errors="coerce")
            out[f"{name}__year"] = d.dt.year
            out[f"{name}__month"] = d.dt.month
            out[f"{name}__dayofweek"] = d.dt.day_of_week
            out[f"{name}__ordinal"] = (d - pd.Timestamp("1970-01-01")).dt.days
        else:
            out[name] = s.astype(object).where(s.notna(), None).map(lambda v: None if v is None else str(v))
    return out


def _preprocessor(X: pd.DataFrame) -> ColumnTransformer:
    num_cols = [c for c in X.columns if pd.api.types.is_numeric_dtype(X[c])]
    cat_cols = [c for c in X.columns if c not in num_cols]
    transformers = []
    if num_cols:
        transformers.append(("num", Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler())]), num_cols))
    if cat_cols:
        transformers.append(
            (
                "cat",
                Pipeline(
                    [
                        ("impute", SimpleImputer(strategy="constant", fill_value="Unknown")),
                        ("onehot", OneHotEncoder(handle_unknown="infrequent_if_exist", max_categories=20, sparse_output=False)),
                    ]
                ),
                cat_cols,
            )
        )
    return ColumnTransformer(transformers, remainder="drop")


def _candidates(task: str, n_rows: int) -> dict:
    trees = 150 if n_rows < 50_000 else 80
    if task == "classification":
        return {
            "Logistic Regression": LogisticRegression(max_iter=2000),
            "Random Forest": RandomForestClassifier(n_estimators=trees, n_jobs=-1, random_state=42, min_samples_leaf=2),
            "Gradient Boosting": HistGradientBoostingClassifier(random_state=42),
        }
    return {
        "Ridge Regression": Ridge(alpha=1.0),
        "Random Forest": RandomForestRegressor(n_estimators=trees, n_jobs=-1, random_state=42, min_samples_leaf=2),
        "Gradient Boosting": HistGradientBoostingRegressor(random_state=42),
    }


def positive_class(classes: list[str]) -> str | None:
    if len(classes) != 2:
        return None
    for c in classes:
        if str(c).strip().lower() in POSITIVE_TOKENS:
            return c
    return classes[1]


# ---------------------------------------------------------------- training
def train(
    df: pd.DataFrame,
    profile: dict,
    target: str,
    features: list[str] | None = None,
    task: str | None = None,
) -> TrainResult:
    started = time.time()
    profile_cols = {c["name"]: c for c in profile["column_profiles"]}
    if target not in df.columns:
        raise TrainingError(f"Target column '{target}' not found")

    data = df[df[target].notna()].copy()
    if len(data) < MIN_ROWS:
        raise TrainingError(f"Need at least {MIN_ROWS} rows with a value for '{target}' (found {len(data)})")

    target_sem = profile_cols[target]["semantic_type"]
    if target_sem in {"id", "text", "empty", "datetime"}:
        raise TrainingError(f"'{target}' is a {target_sem} column and can't be predicted. Pick a numeric or categorical outcome.")
    task = task or detect_task(data[target], target_sem)

    if features:
        features = [f for f in features if f in df.columns and f != target]
    else:
        features = [c for c in df.columns if c != target and profile_cols[c]["semantic_type"] not in EXCLUDED_TYPES]
    features = [f for f in features if data[f].nunique(dropna=True) > 1]
    if not features:
        raise TrainingError("No usable feature columns were found.")

    schema = _feature_schema(data, profile_cols, features)
    X = prepare_X(data, schema)

    warnings_list: list[str] = []
    if task == "classification":
        y = data[target].astype(str)
        counts = y.value_counts()
        if len(counts) > MAX_CLASSES:
            raise TrainingError(f"'{target}' has {len(counts)} distinct values — too many to classify. Try a numeric target or group categories first.")
        if len(counts) < 2:
            raise TrainingError(f"'{target}' has only one distinct value.")
        rare = counts[counts < 2].index
        if len(rare):
            keep = ~y.isin(rare)
            X, y = X[keep], y[keep]
            warnings_list.append(f"Dropped {len(rare)} classes with fewer than 2 examples.")
        if counts.min() / counts.max() < 0.1:
            warnings_list.append("Classes are imbalanced — check precision/recall, not just accuracy.")
        classes = sorted(y.unique().tolist())
    else:
        y = pd.to_numeric(data[target], errors="coerce")
        keep = y.notna()
        X, y = X[keep], y[keep]
        classes = []

    # Leakage warning: numeric features almost perfectly correlated with a numeric target.
    if task == "regression":
        for f in schema:
            if f["type"] == "numeric":
                r = X[f["name"]].corr(y)
                if pd.notna(r) and abs(r) >= 0.97:
                    warnings_list.append(f"'{f['name']}' is almost identical to the target (r={r:.2f}); it may leak the answer.")

    stratify = y if task == "classification" and y.value_counts().min() >= 2 else None
    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42, stratify=stratify)

    folds = 5 if len(X_train) < 20_000 else 3
    cv = (
        StratifiedKFold(n_splits=min(folds, int(y_train.value_counts().min())) if y_train.value_counts().min() >= 2 else 2, shuffle=True, random_state=42)
        if task == "classification"
        else KFold(n_splits=folds, shuffle=True, random_state=42)
    )
    scoring = "f1_weighted" if task == "classification" else "r2"
    cv_X, cv_y = X_train, y_train
    if len(cv_X) > 20_000:
        idx = cv_X.sample(20_000, random_state=42).index
        cv_X, cv_y = cv_X.loc[idx], cv_y.loc[idx]

    leaderboard = []
    for name, estimator in _candidates(task, len(X)).items():
        pipe = Pipeline([("prep", _preprocessor(X)), ("model", estimator)])
        t0 = time.time()
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                scores = cross_val_score(pipe, cv_X, cv_y, cv=cv, scoring=scoring, n_jobs=1)
            leaderboard.append(
                {"algorithm": name, "score": round(float(np.mean(scores)), 4), "std": round(float(np.std(scores)), 4), "seconds": round(time.time() - t0, 2)}
            )
        except Exception as exc:  # keep going if one algorithm fails
            leaderboard.append({"algorithm": name, "score": None, "std": None, "error": str(exc)[:200]})

    ranked = [r for r in leaderboard if r["score"] is not None]
    if not ranked:
        raise TrainingError("All algorithms failed to train on this data.")
    ranked.sort(key=lambda r: -r["score"])
    best_name = ranked[0]["algorithm"]
    for i, r in enumerate(sorted(leaderboard, key=lambda r: -(r["score"] if r["score"] is not None else -1e9))):
        r["rank"] = i + 1
    leaderboard.sort(key=lambda r: r["rank"])

    best = Pipeline([("prep", _preprocessor(X)), ("model", _candidates(task, len(X))[best_name])])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        best.fit(X_train, y_train)
    pred = best.predict(X_test)

    diagnostics: dict = {"train_rows": int(len(X_train)), "test_rows": int(len(X_test)), "cv_folds": cv.get_n_splits(), "warnings": warnings_list}
    if task == "classification":
        pos = positive_class(classes)
        metrics = {
            "accuracy": round(float(accuracy_score(y_test, pred)), 4),
            "f1": round(float(f1_score(y_test, pred, average="weighted", zero_division=0)), 4),
            "precision": round(float(precision_score(y_test, pred, average="weighted", zero_division=0)), 4),
            "recall": round(float(recall_score(y_test, pred, average="weighted", zero_division=0)), 4),
            "baseline_accuracy": round(float(y_test.value_counts(normalize=True).max()), 4),
        }
        if pos is not None and hasattr(best, "predict_proba"):
            proba = best.predict_proba(X_test)
            pos_idx = list(best.classes_).index(pos)
            try:
                metrics["roc_auc"] = round(float(roc_auc_score((y_test == pos).astype(int), proba[:, pos_idx])), 4)
            except ValueError:
                pass
        labels = classes[:15]
        cm = confusion_matrix(y_test, pred, labels=labels)
        diagnostics["confusion_matrix"] = {"labels": labels, "matrix": cm.tolist()}
        diagnostics["class_distribution"] = [{"label": k, "count": int(v)} for k, v in y.value_counts().items()]
        diagnostics["positive_class"] = pos
        residual_std = None
    else:
        resid = y_test.values - pred
        nonzero = y_test != 0
        mape = float(np.mean(np.abs(resid[nonzero.values] / y_test[nonzero].values)) * 100) if nonzero.any() else None
        metrics = {
            "r2": round(float(r2_score(y_test, pred)), 4),
            "mae": round_sig(float(mean_absolute_error(y_test, pred))),
            "rmse": round_sig(float(np.sqrt(mean_squared_error(y_test, pred)))),
            "mape": round(mape, 2) if mape is not None else None,
            "target_mean": round_sig(float(y.mean())),
        }
        sample = np.random.RandomState(0).choice(len(y_test), size=min(300, len(y_test)), replace=False)
        diagnostics["actual_vs_predicted"] = [
            {"actual": round_sig(float(y_test.values[i])), "predicted": round_sig(float(pred[i]))} for i in sample
        ]
        residual_std = float(np.std(resid))

    # Permutation importance on the original (pre-encoding) feature columns.
    imp_X, imp_y = X_test, y_test
    if len(imp_X) > 2000:
        idx = imp_X.sample(2000, random_state=0).index
        imp_X, imp_y = imp_X.loc[idx], imp_y.loc[idx]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        perm = permutation_importance(best, imp_X, imp_y, n_repeats=5, random_state=42, scoring=scoring, n_jobs=1)
    raw_imp: dict[str, float] = {}
    for col, val in zip(imp_X.columns, perm.importances_mean):
        base = col.split("__")[0]
        raw_imp[base] = raw_imp.get(base, 0.0) + max(float(val), 0.0)
    total = sum(raw_imp.values()) or 1.0
    importance = sorted(
        [{"feature": k, "importance": round(v / total, 4)} for k, v in raw_imp.items()], key=lambda r: -r["importance"]
    )

    headline = metrics.get("f1") if task == "classification" else metrics.get("r2")
    if importance and importance[0]["importance"] >= 0.6 and (headline or 0) >= 0.98:
        warnings_list.append(
            f"'{importance[0]['feature']}' alone explains almost everything and the score is near-perfect. "
            "It may be derived from the target (data leakage) — try retraining without it for a realistic model."
        )

    # Refit on all rows for the deployed model.
    final = Pipeline([("prep", _preprocessor(X)), ("model", _candidates(task, len(X))[best_name])])
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        final.fit(X, y)

    diagnostics["training_seconds"] = round(time.time() - started, 2)
    bundle = {
        "pipeline": final,
        "schema": schema,
        "task": task,
        "target": target,
        "classes": [str(c) for c in final.classes_] if task == "classification" else [],
        "residual_std": residual_std,
        "positive_class": diagnostics.get("positive_class"),
        "importance": importance,
    }
    return TrainResult(
        task=task,
        best_algorithm=best_name,
        metrics=json_safe(metrics),
        leaderboard=json_safe(leaderboard),
        feature_importance=json_safe(importance),
        diagnostics=json_safe(diagnostics),
        feature_schema=json_safe(schema),
        features=features,
        bundle=bundle,
    )


# ---------------------------------------------------------------- inference
def default_row(schema: list[dict]) -> dict:
    return {f["name"]: f.get("default") for f in schema}


def predict_rows(bundle: dict, rows: list[dict]) -> list[dict]:
    schema = bundle["schema"]
    base = default_row(schema)
    full = [{**base, **{k: v for k, v in r.items() if v is not None and v != ""}} for r in rows]
    X = prepare_X(pd.DataFrame(full), schema)
    pipe = bundle["pipeline"]
    out = []
    if bundle["task"] == "classification":
        preds = pipe.predict(X)
        proba = pipe.predict_proba(X) if hasattr(pipe, "predict_proba") else None
        classes = [str(c) for c in pipe.classes_]
        for i, p in enumerate(preds):
            item = {"prediction": str(p)}
            if proba is not None:
                probs = {c: round(float(proba[i][j]), 4) for j, c in enumerate(classes)}
                item["probabilities"] = dict(sorted(probs.items(), key=lambda kv: -kv[1]))
                item["confidence"] = round(float(max(proba[i])), 4)
            out.append(item)
    else:
        preds = pipe.predict(X)
        sd = bundle.get("residual_std") or 0.0
        for p in preds:
            out.append(
                {
                    "prediction": round_sig(float(p), 6),
                    "lower": round_sig(float(p - 1.96 * sd), 6),
                    "upper": round_sig(float(p + 1.96 * sd), 6),
                }
            )
    return json_safe(out)
