import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth as useClerkAuth, useClerk } from "@clerk/react";
import { api, session, setTokenGetter, type MeResponse, type User, type WorkspaceRef } from "@/lib/api";

type AuthState = {
  /** "error" = signed in with Clerk, but the DataPilot server couldn't verify the session. */
  status: "loading" | "authenticated" | "anonymous" | "error";
  error: string | null;
  user: User | null;
  workspaces: WorkspaceRef[];
  workspace: WorkspaceRef | null;
  logout: () => Promise<void>;
  switchWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
  retry: () => void;
  /** Opens Clerk's account settings (email, password, connected accounts, 2FA). */
  manageAccount: () => void;
};

const AuthCtx = createContext<AuthState | null>(null);

/** Signed-in state from Clerk, plus the DataPilot profile and active workspace. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useClerkAuth();
  const clerk = useClerk();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(session.workspaceId);
  // Result of loading the DataPilot profile for a given Clerk user.
  const [loaded, setLoaded] = useState<{ userId: string; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const apply = useCallback((data: MeResponse) => {
    setMe(data);
    const current = data.workspaces.find((w) => w.id === session.workspaceId) ?? data.workspaces[0] ?? null;
    session.workspaceId = current?.id ?? null;
    setWorkspaceId(current?.id ?? null);
  }, []);

  // Every API request carries a fresh Clerk session token. A 401 shows an error screen rather
  // than signing out, so a misconfigured server can't trap the user in a sign-in loop.
  useEffect(() => {
    setTokenGetter(() => getToken());
    return () => setTokenGetter(async () => null);
  }, [getToken]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) return;
    let cancelled = false;
    api
      .me()
      .then((d) => {
        if (cancelled) return;
        apply(d);
        setLoaded({ userId, error: null });
      })
      .catch((e: Error) => !cancelled && setLoaded({ userId, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, userId, apply, attempt]);

  const current = loaded && loaded.userId === userId ? loaded : null;
  const status: AuthState["status"] = !isLoaded
    ? "loading"
    : !isSignedIn
      ? "anonymous"
      : !current
        ? "loading"
        : current.error
          ? "error"
          : "authenticated";

  const logout = useCallback(async () => {
    await signOut({ redirectUrl: "/" });
    session.workspaceId = null;
    setMe(null);
    setWorkspaceId(null);
    qc.clear();
  }, [signOut, qc]);

  const switchWorkspace = useCallback(
    (id: string) => {
      session.workspaceId = id;
      setWorkspaceId(id);
      qc.clear();
    },
    [qc],
  );

  const value = useMemo<AuthState>(
    () => ({
      status,
      error: current?.error ?? null,
      user: status === "authenticated" ? (me?.user ?? null) : null,
      workspaces: me?.workspaces ?? [],
      workspace: me?.workspaces.find((w) => w.id === workspaceId) ?? null,
      logout,
      switchWorkspace,
      refresh: async () => apply(await api.me()),
      retry: () => setAttempt((n) => n + 1),
      manageAccount: () => clerk.openUserProfile(),
    }),
    [status, current?.error, me, workspaceId, logout, switchWorkspace, apply, clerk],
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
