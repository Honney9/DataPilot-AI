import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { Logo } from "@/components/common";

/** Split-screen layout around Clerk's <SignIn>/<SignUp>, which render their own heading and links. */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link to="/">
          <Logo />
        </Link>
        <div className="flex flex-1 items-center justify-center py-12">{children}</div>
      </div>
      <div className="relative hidden overflow-hidden border-l bg-card lg:block">
        <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" aria-hidden />
        <div className="relative flex h-full flex-col justify-center px-16">
          <h2 className="max-w-md text-3xl font-semibold tracking-tight">Make your next decision with evidence, not guesswork.</h2>
          <ul className="mt-8 space-y-3 text-sm text-muted-foreground">
            {[
              "Clean, profile and understand any spreadsheet in seconds",
              "Predict outcomes and see what drives them",
              "Forecast demand and revenue with confidence ranges",
              "Ask questions in plain English",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
