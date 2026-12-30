import { Link } from "react-router-dom";
import {
  ArrowRight,
  Bot,
  Check,
  FileText,
  Lightbulb,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  TrendingUp,
  UploadCloud,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Logo } from "@/components/common";
import { useAuth } from "@/lib/auth";

const FEATURES = [
  { icon: Wand2, title: "Automatic cleaning", body: "Duplicates, blanks, messy numbers and dates are fixed for you — every change is logged, and your original file is never altered." },
  { icon: Lightbulb, title: "Insights in plain English", body: "See which products, regions or customers drive your results, what's trending up or down, and which numbers look unusual." },
  { icon: Target, title: "One-click predictions", body: "Pick the outcome you care about — a sale, a churn, a price — and DataPilot trains and compares models to predict it." },
  { icon: TrendingUp, title: "Forecasts you can trust", body: "Project revenue, orders or demand forward with confidence ranges, backed by an accuracy check on your own history." },
  { icon: SlidersHorizontal, title: "What-if simulator", body: "Move the levers — price, discount, tenure, spend — and watch the predicted outcome change before you commit." },
  { icon: Bot, title: "Ask your data anything", body: "An AI analyst that answers questions by actually computing them on your data, and shows its working." },
];

const STEPS = [
  { icon: UploadCloud, title: "Upload a spreadsheet", body: "Drop in a CSV or Excel export from your POS, store, CRM or accounting tool." },
  { icon: Sparkles, title: "Get instant answers", body: "DataPilot profiles, cleans and analyses it in seconds — no setup, no formulas." },
  { icon: FileText, title: "Decide and share", body: "Run forecasts and scenarios, then share a polished PDF report with your team." },
];

const USE_CASES = [
  { title: "Retail & e-commerce", body: "Forecast next month's demand by store and spot the products carrying your margin." },
  { title: "Subscriptions & services", body: "Predict which customers are likely to leave, and what keeps the others loyal." },
  { title: "Real estate", body: "Estimate fair prices and rental yields from your listings, and see what moves value." },
  { title: "Education & training", body: "Identify learners at risk early and understand which factors improve outcomes." },
];

const PLANS = [
  {
    name: "Starter",
    price: "$0",
    period: "forever",
    blurb: "For trying DataPilot on your own data.",
    features: ["3 datasets", "Up to 10,000 rows each", "Automatic cleaning & insights", "Forecasts & predictions"],
    cta: "Start free",
  },
  {
    name: "Growth",
    price: "$29",
    period: "per month",
    blurb: "For owners who make decisions from data every week.",
    features: ["Unlimited datasets", "Up to 200,000 rows each", "AI data assistant", "What-if simulator", "Branded PDF reports"],
    cta: "Start 14-day trial",
    featured: true,
  },
  {
    name: "Team",
    price: "$79",
    period: "per month",
    blurb: "For small teams sharing one source of truth.",
    features: ["Everything in Growth", "Shared workspaces", "Up to 10 members", "Admin roles", "Priority support"],
    cta: "Start 14-day trial",
  },
];

const FAQ = [
  { q: "Do I need to know data science?", a: "No. If you can export a spreadsheet, you can use DataPilot. It picks sensible defaults, explains results in plain language, and flags anything that needs your attention." },
  { q: "What files can I upload?", a: "CSV, TSV and Excel (.xlsx, .xls) files up to 50 MB. Most exports from point-of-sale, e-commerce, CRM and accounting tools work as-is." },
  { q: "How accurate are the predictions?", a: "Every model is tested on data it hasn't seen, and every forecast is back-tested on your most recent history. You always see the accuracy score — and a warning if something looks too good to be true." },
  { q: "Is my data private?", a: "Your data stays in your workspace and is only visible to its members. You can delete a dataset — with its models and reports — at any time." },
  { q: "Which AI powers the assistant?", a: "DataPilot works with Claude, OpenAI-compatible and open-source models. The assistant computes answers with real calculations on your data rather than guessing." },
];

function HeroVisual() {
  // Illustrative product preview built in HTML/SVG.
  const hist = [32, 36, 34, 41, 39, 45, 44, 50, 48, 55, 53, 60];
  const fc = [60, 63, 66, 68];
  const all = [...hist, ...fc];
  const max = 80;
  const w = 520;
  const h = 170;
  const x = (i: number) => (i / (all.length - 1)) * w;
  const y = (v: number) => h - (v / max) * h;
  const histPath = hist.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  const fcPath = [hist.length - 1, ...fc.map((_, i) => hist.length + i)].map((idx, i) => `${i ? "L" : "M"}${x(idx)},${y(all[idx])}`).join(" ");
  const band =
    fc.map((v, i) => `${i ? "L" : "M"}${x(hist.length + i)},${y(v + 4 + i * 2)}`).join(" ") +
    " " +
    [...fc]
      .reverse()
      .map((v, i) => `L${x(hist.length + fc.length - 1 - i)},${y(v - 4 - (fc.length - 1 - i) * 2)}`)
      .join(" ") +
    " Z";
  return (
    <div className="relative mx-auto w-full max-w-3xl rounded-xl border bg-card p-4 shadow-raised sm:p-6">
      <div className="mb-4 grid grid-cols-3 gap-3">
        {[
          ["Revenue (next 4 months)", "$268K", "+11.6% vs last 4"],
          ["Churn risk this month", "18 customers", "Top driver: contract type"],
          ["Data quality", "96/100", "Ready for modelling"],
        ].map(([l, v, d]) => (
          <div key={l} className="rounded-lg border bg-background p-3">
            <div className="truncate text-[11px] text-muted-foreground">{l}</div>
            <div className="mt-1 text-lg font-semibold tabular sm:text-xl">{v}</div>
            <div className="truncate text-[11px] text-muted-foreground">{d}</div>
          </div>
        ))}
      </div>
      <div className="rounded-lg border bg-background p-3">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-medium">Monthly revenue forecast</span>
          <span className="flex items-center gap-3 text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded" style={{ background: "var(--chart-axis)" }} /> History
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded" style={{ background: "var(--series-1)" }} /> Forecast
            </span>
          </span>
        </div>
        <svg viewBox={`-4 -4 ${w + 8} ${h + 8}`} className="h-auto w-full" aria-hidden>
          {[0.25, 0.5, 0.75, 1].map((t) => (
            <line key={t} x1={0} x2={w} y1={h * t} y2={h * t} stroke="var(--chart-grid)" strokeWidth={1} />
          ))}
          <path d={band} fill="var(--series-1)" fillOpacity={0.12} />
          <path d={histPath} fill="none" stroke="var(--chart-axis)" strokeWidth={2} strokeLinejoin="round" />
          <path d={fcPath} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />
          <circle cx={x(all.length - 1)} cy={y(all[all.length - 1])} r={4} fill="var(--series-1)" stroke="var(--chart-surface)" strokeWidth={2} />
        </svg>
      </div>
    </div>
  );
}

export default function Landing() {
  const { status } = useAuth();
  const authed = status === "authenticated";
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-4 sm:px-6">
          <Link to="/">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#how" className="hover:text-foreground">How it works</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {authed ? (
              <Button asChild size="sm">
                <Link to="/app">Open app <ArrowRight /></Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link to="/login">Sign in</Link>
                </Button>
                <Button asChild size="sm">
                  <Link to="/signup">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" aria-hidden />
        <div className="relative mx-auto max-w-6xl px-4 pb-16 pt-16 text-center sm:px-6 sm:pt-24">
          <div className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground shadow-card">
            <span className="h-1.5 w-1.5 rounded-full bg-success" /> Analytics, forecasting and AI — in one place
          </div>
          <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
            Know what's next for your business.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted-foreground sm:text-lg">
            Upload a spreadsheet. DataPilot cleans it, explains what drives your numbers, forecasts what comes next and lets you test decisions before you make them.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Button asChild size="lg">
              <Link to={authed ? "/app" : "/signup"}>
                Start free — no card needed <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href="#how">See how it works</a>
            </Button>
          </div>
          <div className="mt-14">
            <HeroVisual />
          </div>
        </div>
      </section>

      <section id="features" className="border-t bg-card/40 py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-semibold tracking-tight">A data team in a browser tab</h2>
            <p className="mt-3 text-muted-foreground">Everything a growing business needs to turn records into decisions — without hiring analysts or learning code.</p>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-lg border bg-card p-6 shadow-card">
                <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-md bg-accent text-accent-foreground">
                  <f.icon className="h-4.5 w-4.5" />
                </div>
                <h3 className="font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="how" className="py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-semibold tracking-tight">From spreadsheet to decision in minutes</h2>
          </div>
          <div className="mt-12 grid gap-8 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <div key={s.title} className="relative">
                <div className="mb-4 flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{i + 1}</span>
                  <s.icon className="h-5 w-5 text-muted-foreground" />
                </div>
                <h3 className="font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{s.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {USE_CASES.map((u) => (
              <div key={u.title} className="rounded-lg border p-5">
                <h3 className="text-sm font-semibold">{u.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{u.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-y bg-card/40 py-16">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 sm:px-6 md:grid-cols-[1fr_1.2fr]">
          <div>
            <ShieldCheck className="mb-3 h-6 w-6 text-primary" />
            <h2 className="text-2xl font-semibold tracking-tight">Honest numbers, not black boxes</h2>
            <p className="mt-3 text-muted-foreground">Every insight is calculated from your data. Every model shows how it was tested. Every AI answer shows the calculations it ran.</p>
          </div>
          <ul className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              "Accuracy measured on held-out data",
              "Forecasts back-tested on recent history",
              "Leakage and imbalance warnings",
              "Cleaning log for every change",
              "Original file always preserved",
              "Works without AI if you prefer",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="pricing" className="py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-semibold tracking-tight">Simple pricing that grows with you</h2>
            <p className="mt-3 text-muted-foreground">Start free. Upgrade when DataPilot becomes part of how you run the business.</p>
          </div>
          <div className="mt-12 grid gap-4 lg:grid-cols-3">
            {PLANS.map((p) => (
              <div key={p.name} className={`flex flex-col rounded-xl border bg-card p-6 shadow-card ${p.featured ? "border-primary ring-1 ring-primary" : ""}`}>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{p.name}</h3>
                  {p.featured && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Most popular</span>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{p.blurb}</p>
                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-4xl font-semibold tracking-tight">{p.price}</span>
                  <span className="text-sm text-muted-foreground">{p.period}</span>
                </div>
                <ul className="mt-6 flex-1 space-y-2.5 text-sm">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {f}
                    </li>
                  ))}
                </ul>
                <Button asChild className="mt-6" variant={p.featured ? "default" : "outline"}>
                  <Link to="/signup">{p.cta}</Link>
                </Button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="border-t bg-card/40 py-20">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-semibold tracking-tight">Questions, answered</h2>
          <Accordion type="single" collapsible className="mt-10">
            {FAQ.map((f, i) => (
              <AccordionItem key={i} value={`q${i}`}>
                <AccordionTrigger className="text-left">{f.q}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <section className="py-20">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Your data already knows the answer.</h2>
          <p className="mt-3 text-muted-foreground">Upload your first spreadsheet and see what it's been trying to tell you.</p>
          <Button asChild size="lg" className="mt-8">
            <Link to={authed ? "/app" : "/signup"}>
              Get started free <ArrowRight />
            </Link>
          </Button>
        </div>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <Logo />
          <div className="flex gap-6">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <Link to="/login" className="hover:text-foreground">Sign in</Link>
          </div>
          <span>© {new Date().getFullYear()} DataPilot AI</span>
        </div>
      </footer>
    </div>
  );
}
