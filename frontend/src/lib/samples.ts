import { api, type Dataset } from "@/lib/api";

export const SAMPLES = [
  {
    file: "retail_sales.csv",
    name: "Sample — Café retail sales",
    description: "2.5 years of daily sales across 3 stores and 4 categories. Great for forecasting and finding revenue drivers.",
    tags: ["Forecasting", "Segments"],
  },
  {
    file: "customer_churn.csv",
    name: "Sample — Subscription customers",
    description: "1,800 customers with plan, tenure and usage. Great for predicting churn and testing what-if scenarios.",
    tags: ["Prediction", "What-if"],
  },
] as const;

export async function loadSample(file: string, name: string): Promise<Dataset> {
  const res = await fetch(`/samples/${file}`);
  if (!res.ok) throw new Error("Couldn't load the sample file");
  const blob = await res.blob();
  return api.uploadDataset(new File([blob], file, { type: "text/csv" }), { name });
}
