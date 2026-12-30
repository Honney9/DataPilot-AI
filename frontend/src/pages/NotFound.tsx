import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/common";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 text-center">
      <Logo />
      <div>
        <div className="text-sm font-medium text-primary">404</div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">We couldn't find that page</h1>
        <p className="mt-2 text-sm text-muted-foreground">The link may be broken, or the page may have moved.</p>
      </div>
      <Button asChild>
        <Link to="/">Back to home</Link>
      </Button>
    </div>
  );
}
