import json

import numpy as np
import pandas as pd
import pytest

from app.services.charts import auto_charts, build_chart
from app.services.cleaning import CleaningOptions, clean_dataframe
from app.services.ingestion import IngestionError, read_table
from app.services.insights import compute_insights
from app.services.ml import automl, forecast, whatif
from app.services.profiling import infer_semantic_type, profile_dataframe
from tests.conftest import to_csv_bytes


def prep(df):
    raw, _ = read_table(to_csv_bytes(df), ".csv", 200_000)
    clean, log = clean_dataframe(raw)
    return clean, log, profile_dataframe(clean)


def test_ingestion_semicolon_and_errors():
    df, sampled = read_table(b"a;b\n1;x\n2;y\n", ".csv", 100)
    assert list(df.columns) == ["a", "b"] and len(df) == 2 and not sampled
    with pytest.raises(IngestionError):
        read_table(b"", ".csv", 100)
    with pytest.raises(IngestionError):
        read_table(b"abc", ".pdf", 100)


def test_ingestion_keeps_none_as_category():
    df, _ = read_table(b"edu,score\nNone,1\nBachelor,2\n,3\n", ".csv", 100)
    assert df["edu"].tolist()[0] == "None" and pd.isna(df["edu"].tolist()[2])


def test_semantic_types():
    assert infer_semantic_type(pd.Series(["Yes", "No", "Yes"]), "flag") == "boolean"
    assert infer_semantic_type(pd.Series(["2024-01-01", "2024-02-03", "2024-03-05"]), "d") == "datetime"
    assert infer_semantic_type(pd.Series(["$1,200", "$3,400.50", "$90"]), "amt") == "numeric"
    assert infer_semantic_type(pd.Series([f"ID{i}" for i in range(50)]), "code") == "id"


def test_cleaning_is_logged_and_non_destructive(sales_df):
    clean, log, profile = prep(sales_df)
    steps = {s["step"] for s in log}
    assert {"rename_columns", "drop_duplicates", "fill_missing", "convert_type"} <= steps
    assert "order_date" in clean.columns and pd.api.types.is_datetime64_any_dtype(clean["order_date"])
    # Original casing is preserved (no global lowercasing).
    assert set(clean["region"].unique()) == {"North", "South", "West"}
    assert clean["channel"].isna().sum() == 0
    assert profile["quality"]["score"] > 80


def test_error_and_unknown_placeholders_become_missing():
    # Shaped like Kaggle's "dirty cafe sales": placeholders mixed into numbers, dates and text.
    csv = (
        "Item,Quantity,Price,Transaction Date,Discount\n"
        "Coffee,2,2.0,2023-01-01,None\n"
        "ERROR,3,3.0,2023-01-02,None\n"
        "Tea,UNKNOWN,1.5,ERROR,Student\n"
        "Cake,error,3.0,unknown,None\n"
        "Coffee,1,Unknown,2023-01-05,Student\n"
        "Tea,4,1.5,2023-01-06,None\n"
    ).encode()
    raw, _ = read_table(csv, ".csv", 100)
    clean, log = clean_dataframe(raw, CleaningOptions(missing_strategy="none"))
    assert clean["item"].isna().sum() == 1 and clean["quantity"].isna().sum() == 2 and clean["price"].isna().sum() == 1
    assert clean["transaction_date"].isna().sum() == 2
    # With the placeholders gone, the columns get their real types.
    assert pd.api.types.is_numeric_dtype(clean["quantity"]) and pd.api.types.is_datetime64_any_dtype(clean["transaction_date"])
    # "None" is a real category here and is kept.
    assert (clean["discount"] == "None").sum() == 4
    assert sum(s["affected"] for s in log if s["step"] == "standardise_missing") == 6


def test_cleaning_options_respected(sales_df):
    raw, _ = read_table(to_csv_bytes(sales_df), ".csv", 200_000)
    clean, _ = clean_dataframe(raw, CleaningOptions(drop_duplicates=False, missing_strategy="none", normalize_columns=False))
    assert len(clean) == len(sales_df) and "Order Date" in clean.columns and clean["Channel"].isna().sum() > 0


def test_insights_and_charts(sales_df):
    clean, _, profile = prep(sales_df)
    ins = compute_insights(clean, profile)
    json.dumps(ins)
    assert ins["trends"] and any(s["metric"] == "revenue" and s["direction"] == "up" for s in ins["trends"]["series"])
    assert any(s["dimension"] == "region" for s in ins["segments"])
    assert ins["cards"]
    charts = auto_charts(clean, profile)
    json.dumps(charts)
    assert len(charts) >= 3
    bar = build_chart(clean, "region", "revenue", "sum", "bar")
    assert {d["region"] for d in bar["data"]} == {"North", "South", "West"}
    line = build_chart(clean, "order_date", "revenue", "sum", "line", "month")
    assert len(line["data"]) == 24


def test_automl_classification_predict_and_whatif(churn_df):
    clean, _, profile = prep(churn_df)
    result = automl.train(clean, profile, "churned")
    assert result.task == "classification"
    assert "customer_id" not in result.features  # ids are excluded
    assert result.metrics["accuracy"] > result.metrics["baseline_accuracy"] - 0.05
    assert {i["feature"] for i in result.feature_importance} >= {"tenure_months", "contract"}
    pred = automl.predict_rows(result.bundle, [{"tenure_months": 2, "monthly_charges": 110, "contract": "Monthly"}])[0]
    assert pred["prediction"] in {"Yes", "No"} and abs(sum(pred["probabilities"].values()) - 1) < 1e-3
    sim = whatif.simulate(result.bundle, {"contract": "Monthly"})
    assert sim["target_class"] == "Yes" and sim["sensitivity"]
    json.dumps(sim)


def test_automl_regression(sales_df):
    clean, _, profile = prep(sales_df)
    result = automl.train(clean, profile, "units", features=["region", "channel", "order_date", "unit_price"])
    assert result.task == "regression" and result.metrics["r2"] > 0.3
    pred = automl.predict_rows(result.bundle, [{"region": "North"}])[0]
    assert pred["lower"] <= pred["prediction"] <= pred["upper"]


def test_automl_rejects_bad_targets(churn_df):
    clean, _, profile = prep(churn_df)
    with pytest.raises(automl.TrainingError):
        automl.train(clean, profile, "customer_id")


def test_forecast(sales_df):
    clean, _, _ = prep(sales_df)
    res = forecast.forecast(clean, "order_date", "revenue", "sum", "MS", 6)
    assert len(res["forecast"]) == 6 and res["method"] in forecast.METHODS
    assert all(p["lower"] <= p["value"] <= p["upper"] for p in res["forecast"])
    assert res["metrics"]["mape"] is not None and res["metrics"]["mape"] < 30
    with pytest.raises(forecast.ForecastError):
        forecast.forecast(clean.head(5), "order_date", "revenue", "sum", "MS", 3)


def test_forecast_drops_partial_last_period():
    dates = pd.date_range("2022-01-01", "2024-03-05", freq="D")
    df = pd.DataFrame({"d": dates, "v": np.ones(len(dates))})
    res = forecast.forecast(df, "d", "v", "sum", "MS", 3)
    assert res["history"][-1]["date"] == "2024-02-01" and res["metrics"]["dropped_partial_period"]
