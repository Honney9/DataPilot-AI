from app.services import assistant
from app.services.llm.base import AgentResult
from tests.conftest import clerk_headers, to_csv_bytes

API = "/api/v1"


def upload(client, auth, df, name="sales.csv"):
    r = client.post(f"{API}/datasets", headers=auth, files={"file": (name, to_csv_bytes(df), "text/csv")})
    assert r.status_code == 201, r.text
    return r.json()


def test_auth_flow(client):
    assert client.get(f"{API}/datasets").status_code == 401
    h = clerk_headers("user_ana", "Ana@Example.com", "Ana Silva")
    me = client.get(f"{API}/auth/me", headers=h).json()
    assert me["user"]["email"] == "ana@example.com" and me["user"]["name"] == "Ana Silva"
    assert [w["name"] for w in me["workspaces"]] == ["Ana's workspace"] and me["workspaces"][0]["role"] == "owner"
    renamed = client.patch(f"{API}/auth/me", headers=h, json={"name": "Ana S."}).json()
    assert renamed["user"]["name"] == "Ana S."
    # The email/password endpoints are gone.
    assert client.post(f"{API}/auth/login", json={"email": "ana@example.com", "password": "x" * 8}).status_code in (404, 405)
    assert client.post(f"{API}/auth/signup", json={"name": "A", "email": "a@example.com", "password": "x" * 8}).status_code in (404, 405)


def test_dataset_lifecycle_and_isolation(client, auth, other_auth, sales_df):
    ds = upload(client, auth, sales_df)
    assert ds["rows"] > 0 and ds["profile"]["quality"]["score"] > 0 and ds["cleaning_log"]
    did = ds["id"]

    rows = client.get(f"{API}/datasets/{did}/rows?page=2&page_size=10&sort=revenue&desc=true", headers=auth).json()
    assert len(rows["rows"]) == 10 and rows["total"] == ds["rows"]
    raw = client.get(f"{API}/datasets/{did}/rows?view=raw", headers=auth).json()
    assert "Order Date" in [c["name"] for c in raw["columns"]]
    assert client.get(f"{API}/datasets/{did}/download", headers=auth).text.startswith("order_date")
    assert client.get(f"{API}/datasets/{did}/insights", headers=auth).json()["cards"]
    assert client.get(f"{API}/datasets/{did}/charts", headers=auth).json()
    chart = client.post(f"{API}/datasets/{did}/charts", headers=auth, json={"x": "region", "y": "revenue", "agg": "mean"})
    assert chart.status_code == 200 and len(chart.json()["data"]) == 3
    assert client.post(f"{API}/datasets/{did}/charts", headers=auth, json={"x": "nope"}).status_code == 422

    # Another user's workspace can't see it.
    assert client.get(f"{API}/datasets/{did}", headers=other_auth).status_code == 404
    assert all(d["id"] != did for d in client.get(f"{API}/datasets", headers=other_auth).json())

    recleaned = client.post(f"{API}/datasets/{did}/clean", headers=auth, json={"drop_duplicates": False}).json()
    assert recleaned["rows"] == len(sales_df)


def test_upload_rejects_bad_files(client, auth):
    r = client.post(f"{API}/datasets", headers=auth, files={"file": ("x.pdf", b"%PDF", "application/pdf")})
    assert r.status_code == 415
    r = client.post(f"{API}/datasets", headers=auth, files={"file": ("x.csv", b"", "text/csv")})
    assert r.status_code == 422


def test_models_forecasts_reports(client, auth, churn_df, sales_df):
    ds = upload(client, auth, churn_df, "churn.csv")
    did = ds["id"]
    targets = {t["column"]: t["task"] for t in client.get(f"{API}/datasets/{did}/targets", headers=auth).json()}
    assert targets["churned"] == "classification" and "customer_id" not in targets

    m = client.post(f"{API}/datasets/{did}/models", headers=auth, json={"target": "churned"})
    assert m.status_code == 202
    model = client.get(f"{API}/models/{m.json()['id']}", headers=auth).json()  # background task ran synchronously
    assert model["status"] == "succeeded", model["error"]
    assert model["leaderboard"] and model["feature_schema"]

    p = client.post(f"{API}/models/{model['id']}/predict", headers=auth, json={"inputs": {"contract": "Monthly"}}).json()
    assert p["prediction"] in {"Yes", "No"}
    w = client.post(f"{API}/models/{model['id']}/whatif", headers=auth, json={"scenario": {"tenure_months": 60}}).json()
    assert w["sensitivity"]

    bad = client.post(f"{API}/datasets/{did}/models", headers=auth, json={"target": "customer_id"}).json()
    assert client.get(f"{API}/models/{bad['id']}", headers=auth).json()["status"] == "failed"

    sales = upload(client, auth, sales_df, "sales2.csv")
    f = client.post(f"{API}/datasets/{sales['id']}/forecasts", headers=auth, json={"date_column": "order_date", "value_column": "revenue", "freq": "MS", "horizon": 6})
    assert f.status_code == 201 and len(f.json()["result"]["forecast"]) == 6
    assert client.post(f"{API}/datasets/{sales['id']}/forecasts", headers=auth, json={"date_column": "region"}).status_code == 422

    r = client.post(f"{API}/datasets/{did}/reports", headers=auth, json={})
    report = client.get(f"{API}/reports/{r.json()['id']}", headers=auth).json()
    assert report["status"] == "succeeded", report["error"]
    assert report["content"]["narrative_source"] == "rules" and report["content"]["recommendations"]
    pdf = client.get(f"{API}/reports/{report['id']}/pdf", headers=auth)
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"

    overview = client.get(f"{API}/workspaces/current/overview", headers=auth).json()
    assert overview["counts"]["models"] >= 1 and overview["counts"]["reports"] >= 1


def test_chat_without_llm_falls_back(client, auth, sales_df):
    ds = upload(client, auth, sales_df, "chat.csv")
    conv = client.post(f"{API}/datasets/{ds['id']}/conversations", headers=auth).json()
    r = client.post(f"{API}/conversations/{conv['id']}/messages", headers=auth, json={"content": "Which region sells most?"})
    assert r.status_code == 200
    msg = r.json()["assistant_message"]
    assert msg["role"] == "assistant" and "isn't connected" in msg["content"]
    convs = client.get(f"{API}/datasets/{ds['id']}/conversations", headers=auth).json()
    assert convs[0]["title"].startswith("Which region")


class FakeLLM:
    """Scripted provider that calls the aggregate tool, like a real model would."""

    name, model, available = "fake", "fake-1", True

    def complete(self, system, prompt, max_tokens=4000):
        return '{"executive_summary": "ok", "key_findings": ["a"], "recommendations": ["b"], "risks": ["c"]}'

    def run_tools(self, system, history, tools, execute, max_steps=6):
        out = execute("aggregate", {"group_by": ["region"], "metric": "revenue", "agg": "sum"})
        top = __import__("json").loads(out)["rows"][0]
        return AgentResult(text=f"**{top['region']}** has the highest revenue.", steps=[])


def test_assistant_tools_with_fake_llm(sales_df):
    from app.services.cleaning import clean_dataframe
    from app.services.insights import compute_insights
    from app.services.profiling import profile_dataframe

    clean, _ = clean_dataframe(sales_df)
    profile = profile_dataframe(clean)
    reply = assistant.answer(FakeLLM(), "Sales", clean, profile, compute_insights(clean, profile),
                             [{"role": "user", "content": "Top region?"}], [], lambda _id: {})
    assert "North" in reply["content"]
    assert reply["table"]["rows"][0]["region"] == "North" and reply["chart"]["type"] == "bar"

    tools = assistant.DatasetTools(clean, profile, [], lambda _id: {})
    filtered = __import__("json").loads(tools.execute("aggregate", {"agg": "count", "filters": [{"column": "region", "op": "==", "value": "north"}]}))
    assert filtered["filtered_rows"] == (clean["region"] == "North").sum()
    trend = __import__("json").loads(tools.execute("aggregate", {"agg": "sum", "metric": "revenue", "group_by": ["order_date"], "time_bucket": "quarter"}))
    assert trend["groups"] == 8
