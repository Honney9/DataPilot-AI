"""Business report: facts are computed, narrative is written by the LLM (or rules), output is a branded PDF."""

import io
import json
from datetime import datetime, timezone

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.enums import TA_LEFT  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.platypus import (  # noqa: E402
    Image,
    KeepTogether,
    ListFlowable,
    ListItem,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)
from xml.sax.saxutils import escape  # noqa: E402

from app.services.llm.base import LLMError, LLMProvider  # noqa: E402
from app.utils import fmt_num, safe_json_loads  # noqa: E402

BRAND = "#2563EB"
INK = "#0F172A"
MUTED = "#64748B"
LINE = "#E2E8F0"

NARRATIVE_SYSTEM = """You are a senior business analyst writing a concise report for a small-business owner.
Use ONLY the facts provided. Do not invent numbers. Write in plain, confident business English.
Return a single JSON object with keys:
  "executive_summary": string (3-5 sentences),
  "key_findings": array of 3-6 strings,
  "recommendations": array of 3-5 specific, actionable strings tied to the facts,
  "risks": array of 1-3 strings about data limitations or uncertainty.
Return JSON only."""


# ---------------------------------------------------------------- facts
def build_facts(dataset: dict, profile: dict, insights: dict, models: list[dict], forecasts: list[dict]) -> dict:
    q = profile["quality"]
    facts = {
        "dataset": {"name": dataset["name"], "rows": profile["rows"], "columns": profile["columns"]},
        "data_quality": {k: q[k] for k in ("score", "completeness", "duplicate_rows", "missing_cells")},
        "insights": [f"{c['title']}: {c['body']}" for c in insights.get("cards", [])],
        "trends": [
            {k: s[k] for k in ("metric", "direction", "slope_pct_of_mean", "last_change_pct")}
            for s in (insights.get("trends") or {}).get("series", [])
        ],
        "top_segments": [
            {k: s[k] for k in ("dimension", "metric", "top", "bottom", "spread_pct")} for s in insights.get("segments", [])[:4]
        ],
        "correlations": insights.get("correlations", {}).get("top_pairs", [])[:5],
        "models": [
            {
                "target": m["target"],
                "task": m["task"],
                "algorithm": m["best_algorithm"],
                "metrics": m["metrics"],
                "top_drivers": m["feature_importance"][:5],
                "warnings": m.get("diagnostics", {}).get("warnings", []),
            }
            for m in models
        ],
        "forecasts": [
            {"metric": f["value_column"], "agg": f["agg"], "method": f["method"], "accuracy_pct": f["metrics"].get("accuracy_pct"), "summary": f["summary"]}
            for f in forecasts
        ],
    }
    return facts


def rule_narrative(facts: dict) -> dict:
    ds, q = facts["dataset"], facts["data_quality"]
    summary = (
        f"This report analyses {fmt_num(ds['rows'])} records across {ds['columns']} fields in '{ds['name']}'. "
        f"Overall data quality is {q['score']}/100 with {q['completeness']}% of values present."
    )
    if facts["trends"]:
        t = facts["trends"][0]
        summary += f" {t['metric']} is trending {t['direction']} ({t['slope_pct_of_mean']:+.1f}% of its average per period)."
    if facts["models"]:
        m = facts["models"][0]
        drivers = ", ".join(d["feature"] for d in m["top_drivers"][:3])
        summary += f" A predictive model for {m['target']} identifies {drivers} as the strongest drivers."

    recs = []
    for seg in facts["top_segments"][:2]:
        recs.append(
            f"Study what makes {seg['dimension']} = '{seg['top']['value']}' outperform on {seg['metric']} and apply it to '{seg['bottom']['value']}'."
        )
    for m in facts["models"][:1]:
        if m["top_drivers"]:
            recs.append(f"Focus improvement efforts on {m['top_drivers'][0]['feature']}, the biggest lever on {m['target']}.")
    for f in facts["forecasts"][:1]:
        g = f["summary"].get("growth_pct")
        if g is not None:
            recs.append(f"Plan capacity for a {g:+.1f}% change in {f['metric'] or 'volume'} over the forecast horizon.")
    if q["score"] < 85:
        recs.append("Improve data capture to reduce missing values — this will make predictions more reliable.")
    if not recs:
        recs.append("Train a prediction model on your key outcome to uncover its main drivers.")

    risks = ["Findings are based on historical data and correlations, which do not prove cause and effect."]
    for m in facts["models"]:
        risks.extend(m["warnings"][:1])
    return {"executive_summary": summary, "key_findings": facts["insights"][:6], "recommendations": recs[:5], "risks": risks[:3]}


def write_narrative(llm: LLMProvider, facts: dict) -> tuple[dict, str]:
    fallback = rule_narrative(facts)
    if not llm.available:
        return fallback, "rules"
    try:
        raw = llm.complete(NARRATIVE_SYSTEM, "FACTS:\n" + json.dumps(facts, default=str), max_tokens=3000)
    except LLMError:
        return fallback, "rules"
    parsed = safe_json_loads(raw)
    out = {}
    for key in ("executive_summary", "key_findings", "recommendations", "risks"):
        val = parsed.get(key)
        if key == "executive_summary":
            out[key] = val if isinstance(val, str) and val.strip() else fallback[key]
        else:
            out[key] = [str(v) for v in val] if isinstance(val, list) and val else fallback[key]
    return out, llm.name


def build_content(title: str, dataset: dict, profile: dict, insights: dict, models: list[dict], forecasts: list[dict], llm: LLMProvider) -> dict:
    facts = build_facts(dataset, profile, insights, models, forecasts)
    narrative, source = write_narrative(llm, facts)
    q = profile["quality"]
    kpis = [
        {"label": "Records", "value": fmt_num(profile["rows"])},
        {"label": "Fields", "value": str(profile["columns"])},
        {"label": "Data quality", "value": f"{q['score']}/100"},
        {"label": "Completeness", "value": f"{q['completeness']}%"},
    ]
    return {
        "title": title,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "dataset_name": dataset["name"],
        "narrative_source": source,
        "kpis": kpis,
        **narrative,
        "trends": (insights.get("trends") or {}),
        "segments": insights.get("segments", [])[:3],
        "models": facts["models"],
        "forecasts": [
            {**facts["forecasts"][i], "history": f["result"].get("history", [])[-36:], "points": f["result"].get("forecast", [])}
            for i, f in enumerate(forecasts)
        ],
    }


# ---------------------------------------------------------------- PDF
def _fig_to_image(fig, width_mm: float = 170) -> Image:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=180, bbox_inches="tight")
    plt.close(fig)
    buf.seek(0)
    w, h = fig.get_size_inches()
    width = width_mm * mm
    return Image(buf, width=width, height=width * h / w)


def _style_axes(ax):
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(LINE)
    ax.tick_params(colors=MUTED, labelsize=8)
    ax.grid(axis="y", color=LINE, linewidth=0.6)
    ax.set_axisbelow(True)


def _trend_chart(series: dict):
    fig, ax = plt.subplots(figsize=(7, 2.6))
    pts = series["points"]
    ax.plot([p["date"][:10] for p in pts], [p["value"] for p in pts], color=BRAND, linewidth=2)
    ax.set_title(f"{series['metric']} over time", fontsize=10, color=INK, loc="left")
    step = max(1, len(pts) // 8)
    ax.set_xticks(range(0, len(pts), step))
    ax.set_xticklabels([pts[i]["date"][:7] for i in range(0, len(pts), step)], rotation=0)
    _style_axes(ax)
    return fig


def _bar_chart(labels: list[str], values: list[float], title: str):
    fig, ax = plt.subplots(figsize=(7, 0.35 * len(labels) + 0.8))
    ax.barh(labels[::-1], values[::-1], color=BRAND, height=0.6)
    ax.set_title(title, fontsize=10, color=INK, loc="left")
    _style_axes(ax)
    ax.grid(axis="x", color=LINE, linewidth=0.6)
    ax.grid(axis="y", visible=False)
    return fig


def _forecast_chart(f: dict):
    fig, ax = plt.subplots(figsize=(7, 2.6))
    hist, pts = f["history"], f["points"]
    n = len(hist)
    ax.plot(range(n), [p["value"] for p in hist], color=INK, linewidth=1.6, label="History")
    xs = range(n - 1, n + len(pts))
    ax.plot(xs, [hist[-1]["value"], *[p["value"] for p in pts]], color=BRAND, linewidth=2, linestyle="--", label="Forecast")
    ax.fill_between(range(n, n + len(pts)), [p["lower"] for p in pts], [p["upper"] for p in pts], color=BRAND, alpha=0.15, linewidth=0)
    labels = [p["date"] for p in hist] + [p["date"] for p in pts]
    step = max(1, len(labels) // 8)
    ax.set_xticks(range(0, len(labels), step))
    ax.set_xticklabels([labels[i][:7] for i in range(0, len(labels), step)])
    ax.set_title(f"Forecast — {f['metric'] or 'records'} ({f['agg']})", fontsize=10, color=INK, loc="left")
    ax.legend(frameon=False, fontsize=8)
    _style_axes(ax)
    return fig


def render_pdf(content: dict, path) -> None:
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=22, leading=26, textColor=colors.HexColor(INK), alignment=TA_LEFT, spaceAfter=4)
    sub = ParagraphStyle("sub", parent=styles["Normal"], fontSize=9.5, textColor=colors.HexColor(MUTED), spaceAfter=14)
    h2 = ParagraphStyle("h2", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=13, textColor=colors.HexColor(INK), spaceBefore=14, spaceAfter=6)
    body = ParagraphStyle("body", parent=styles["Normal"], fontSize=10, leading=15, textColor=colors.HexColor("#1E293B"))
    small = ParagraphStyle("small", parent=body, fontSize=8.5, textColor=colors.HexColor(MUTED))

    def bullets(items):
        return ListFlowable(
            [ListItem(Paragraph(escape(str(i)), body), leftIndent=10, value="•") for i in items],
            bulletType="bullet", start="•", leftIndent=12, bulletColor=colors.HexColor(BRAND),
        )

    story = []
    brand_bar = Table([[""]], colWidths=[170 * mm], rowHeights=[3])
    brand_bar.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(BRAND))]))
    story += [brand_bar, Spacer(1, 10)]
    story.append(Paragraph("DATAPILOT AI · BUSINESS REPORT", ParagraphStyle("eyebrow", parent=small, textColor=colors.HexColor(BRAND), fontName="Helvetica-Bold")))
    story.append(Paragraph(escape(content["title"]), h1))
    generated = datetime.fromisoformat(content["generated_at"]).strftime("%d %B %Y")
    story.append(Paragraph(f"Dataset: {escape(content['dataset_name'])} · Generated {generated}", sub))

    kpi_cells = [[Paragraph(f"<font size=8 color='{MUTED}'>{escape(k['label'].upper())}</font><br/><font size=15><b>{escape(k['value'])}</b></font>", body) for k in content["kpis"]]]
    kpis = Table(kpi_cells, colWidths=[42.5 * mm] * len(content["kpis"]))
    kpis.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor(LINE)),
        ("INNERGRID", (0, 0), (-1, -1), 0.6, colors.HexColor(LINE)),
        ("TOPPADDING", (0, 0), (-1, -1), 8), ("BOTTOMPADDING", (0, 0), (-1, -1), 8), ("LEFTPADDING", (0, 0), (-1, -1), 8),
    ]))
    story += [kpis, Spacer(1, 6)]

    story += [Paragraph("Executive summary", h2), Paragraph(escape(content["executive_summary"]), body)]
    story += [Paragraph("Key findings", h2), bullets(content["key_findings"])]

    trend_series = (content.get("trends") or {}).get("series", [])
    if trend_series:
        story.append(Paragraph("Trends", h2))
        for s in trend_series[:2]:
            story.append(KeepTogether([_fig_to_image(_trend_chart(s))]))

    for seg in content.get("segments", [])[:2]:
        groups = seg["groups"][:10]
        fig = _bar_chart([g["value"] for g in groups], [g["mean"] for g in groups], f"Average {seg['metric']} by {seg['dimension']}")
        story.append(KeepTogether([_fig_to_image(fig, 150)]))

    for m in content.get("models", []):
        story.append(Paragraph(f"Prediction model — {escape(m['target'])}", h2))
        metric_txt = ", ".join(f"{k.upper()}: {v}" for k, v in m["metrics"].items() if v is not None and k in {"accuracy", "f1", "roc_auc", "r2", "mae", "mape"})
        story.append(Paragraph(f"{escape(m['algorithm'])} ({m['task']}). {escape(metric_txt)}", body))
        if m["top_drivers"]:
            d = m["top_drivers"][:8]
            fig = _bar_chart([x["feature"] for x in d], [x["importance"] * 100 for x in d], "Top drivers (% of predictive power)")
            story.append(KeepTogether([_fig_to_image(fig, 150)]))
        for w in m["warnings"]:
            story.append(Paragraph(f"Note: {escape(w)}", small))

    for f in content.get("forecasts", []):
        story.append(Paragraph(f"Forecast — {escape(f['metric'] or 'record count')}", h2))
        s = f["summary"]
        txt = f"Method: {f['method']}."
        if f.get("accuracy_pct") is not None:
            txt += f" Backtest accuracy ≈ {f['accuracy_pct']}%."
        if s.get("growth_pct") is not None:
            txt += f" Expected change vs the previous equal period: {s['growth_pct']:+.1f}%."
        story.append(Paragraph(escape(txt), body))
        if f.get("history") and f.get("points"):
            story.append(KeepTogether([_fig_to_image(_forecast_chart(f))]))

    story += [Paragraph("Recommendations", h2), bullets(content["recommendations"])]
    story += [Paragraph("Limitations", h2), bullets(content["risks"])]
    source = "AI-written narrative based on computed facts" if content["narrative_source"] != "rules" else "Rule-based narrative"
    story += [Spacer(1, 16), Paragraph(f"{source}. All figures are computed directly from your data by DataPilot AI.", small)]

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor(MUTED))
        canvas.drawString(20 * mm, 12 * mm, "DataPilot AI")
        canvas.drawRightString(190 * mm, 12 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=20 * mm, title=content["title"])
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
