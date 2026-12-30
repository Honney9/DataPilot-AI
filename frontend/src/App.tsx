import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/lib/auth";
import { CLERK_PUBLISHABLE_KEY } from "@/lib/authConfig";
import { ApiError } from "@/lib/api";
import { Logo, PageSkeleton } from "@/components/common";
import { Button } from "@/components/ui/button";
import { ClerkRouterProvider } from "@/components/ClerkRouterProvider";

const Landing = lazy(() => import("@/pages/Landing"));
const Login = lazy(() => import("@/pages/auth/Login"));
const Signup = lazy(() => import("@/pages/auth/Signup"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const AppShell = lazy(() => import("@/components/layout/AppShell"));
const Dashboard = lazy(() => import("@/pages/app/Dashboard"));
const Datasets = lazy(() => import("@/pages/app/Datasets"));
const Settings = lazy(() => import("@/pages/app/Settings"));
const DatasetLayout = lazy(() => import("@/components/layout/DatasetLayout"));
const DatasetOverview = lazy(() => import("@/pages/dataset/Overview"));
const DataPage = lazy(() => import("@/pages/dataset/Data"));
const Explore = lazy(() => import("@/pages/dataset/Explore"));
const InsightsPage = lazy(() => import("@/pages/dataset/Insights"));
const Predict = lazy(() => import("@/pages/dataset/Predict"));
const ForecastPage = lazy(() => import("@/pages/dataset/Forecast"));
const Simulate = lazy(() => import("@/pages/dataset/Simulate"));
const Assistant = lazy(() => import("@/pages/dataset/Assistant"));
const Reports = lazy(() => import("@/pages/dataset/Reports"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

function FullPageLoader() {
  return (
    <div className="mx-auto max-w-5xl p-8">
      <PageSkeleton />
    </div>
  );
}

/** Signed in with Clerk, but the DataPilot server rejected the session (usually a config mismatch). */
function SessionError() {
  const { error, retry, logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-lg border bg-card p-6 text-center shadow-card">
        <Logo />
        <h1 className="mt-6 text-lg font-semibold">We couldn't open your workspace</h1>
        <p className="mt-2 text-sm text-muted-foreground">You're signed in, but the DataPilot server couldn't verify your session.</p>
        {error && <p className="mt-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{error}</p>}
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="outline" onClick={() => void logout()}>
            Sign out
          </Button>
          <Button onClick={retry}>Try again</Button>
        </div>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullPageLoader />;
  if (status === "error") return <SessionError />;
  if (status === "anonymous") return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  if (status === "authenticated" || status === "error") return <Navigate to="/app" replace />;
  return <>{children}</>;
}

/** Shown instead of the app when the frontend has no Clerk key (sign-in can't work without it). */
function MissingClerkKey() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-lg border bg-card p-6 shadow-card">
        <Logo />
        <h1 className="mt-6 text-lg font-semibold">Sign-in isn't configured</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          DataPilot uses Clerk for sign-in. Add your Clerk publishable key to <code>frontend/.env</code>, then restart <code>npm run dev</code>:
        </p>
        <pre className="mt-3 overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs">VITE_CLERK_PUBLISHABLE_KEY=pk_test_...</pre>
        <p className="mt-3 text-xs text-muted-foreground">Use the same key as CLERK_PUBLISHABLE_KEY in DataPilot AI/.env.</p>
      </div>
    </div>
  );
}

export default function App() {
  if (!CLERK_PUBLISHABLE_KEY) return <MissingClerkKey />;
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={200}>
          <BrowserRouter>
            {/* Clerk sits inside the router because it navigates with react-router. */}
            <ClerkRouterProvider>
            <AuthProvider>
              <Suspense fallback={<FullPageLoader />}>
                <Routes>
                  <Route path="/" element={<Landing />} />
                  {/* "/*": Clerk uses sub-paths for multi-step flows (e.g. /signup/verify-email-address). */}
                  <Route
                    path="/login/*"
                    element={
                      <GuestOnly>
                        <Login />
                      </GuestOnly>
                    }
                  />
                  <Route
                    path="/signup/*"
                    element={
                      <GuestOnly>
                        <Signup />
                      </GuestOnly>
                    }
                  />
                  <Route
                    path="/app"
                    element={
                      <RequireAuth>
                        <AppShell />
                      </RequireAuth>
                    }
                  >
                    <Route index element={<Dashboard />} />
                    <Route path="datasets" element={<Datasets />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="datasets/:datasetId" element={<DatasetLayout />}>
                      <Route index element={<DatasetOverview />} />
                      <Route path="data" element={<DataPage />} />
                      <Route path="explore" element={<Explore />} />
                      <Route path="insights" element={<InsightsPage />} />
                      <Route path="predict" element={<Predict />} />
                      <Route path="forecast" element={<ForecastPage />} />
                      <Route path="simulate" element={<Simulate />} />
                      <Route path="assistant" element={<Assistant />} />
                      <Route path="reports" element={<Reports />} />
                    </Route>
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </AuthProvider>
            </ClerkRouterProvider>
          </BrowserRouter>
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
