/** Clerk handles all sign-in. Must match CLERK_PUBLISHABLE_KEY in "DataPilot AI/.env". */
export const CLERK_PUBLISHABLE_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined)?.trim() || "";
