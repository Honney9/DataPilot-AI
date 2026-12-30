import { ClerkProvider } from "@clerk/react";
import { useTheme } from "next-themes";
import { useNavigate } from "react-router-dom";
import { CLERK_PUBLISHABLE_KEY } from "@/lib/authConfig";

// Clerk's appearance variables take concrete colours, so each theme gets its own palette
// (kept in sync with the tokens in index.css).
const LIGHT = {
  colorPrimary: "#2563eb",
  colorPrimaryForeground: "#ffffff",
  colorBackground: "#ffffff",
  colorForeground: "#0f172a",
  colorMutedForeground: "#5b6779",
  colorInput: "#ffffff",
  colorInputForeground: "#0f172a",
  colorBorder: "#dbe2ea",
  colorDanger: "#dc2626",
};
const DARK = {
  colorPrimary: "#4b8df5",
  colorPrimaryForeground: "#0b1220",
  colorBackground: "#131a26",
  colorForeground: "#f1f5f9",
  colorMutedForeground: "#9aa7b8",
  colorInput: "#1a2332",
  colorInputForeground: "#f1f5f9",
  colorBorder: "#253041",
  colorDanger: "#f26b6b",
};

/** ClerkProvider wired to react-router navigation and themed like the rest of the app. */
export function ClerkRouterProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const { resolvedTheme } = useTheme();
  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      afterSignOutUrl="/"
      signInUrl="/login"
      signUpUrl="/signup"
      appearance={{
        variables: {
          ...(resolvedTheme === "dark" ? DARK : LIGHT),
          fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
          borderRadius: "0.6rem",
        },
      }}
    >
      {children}
    </ClerkProvider>
  );
}
