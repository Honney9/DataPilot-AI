import {
  BarChart3,
  Bot,
  FileText,
  LayoutDashboard,
  Lightbulb,
  SlidersHorizontal,
  Table2,
  Target,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export type DatasetNavItem = { to: string; label: string; icon: LucideIcon; description: string };

export const DATASET_NAV: DatasetNavItem[] = [
  { to: "", label: "Overview", icon: LayoutDashboard, description: "Quality, columns and cleaning log" },
  { to: "data", label: "Data", icon: Table2, description: "Browse, search and export rows" },
  { to: "explore", label: "Explore", icon: BarChart3, description: "Build charts from any column" },
  { to: "insights", label: "Insights", icon: Lightbulb, description: "Trends, drivers and anomalies" },
  { to: "predict", label: "Predict", icon: Target, description: "Train models on an outcome" },
  { to: "forecast", label: "Forecast", icon: TrendingUp, description: "Project metrics into the future" },
  { to: "simulate", label: "What-if", icon: SlidersHorizontal, description: "Test scenarios on a model" },
  { to: "assistant", label: "Assistant", icon: Bot, description: "Ask questions in plain English" },
  { to: "reports", label: "Reports", icon: FileText, description: "Shareable PDF business reports" },
];
