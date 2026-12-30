import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { Bot, Loader2, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAction, useSystem } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, PageHeader, Panel } from "@/components/common";

export default function Settings() {
  const { user, workspace, refresh, manageAccount } = useAuth();
  const { theme, setTheme } = useTheme();
  const { data: system } = useSystem();
  const members = useQuery({ queryKey: ["members", workspace?.id], queryFn: api.members, enabled: !!workspace });
  const [name, setName] = useState(user?.name ?? "");
  const [wsName, setWsName] = useState(workspace?.name ?? "");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const isAdmin = workspace?.role === "owner" || workspace?.role === "admin";

  const saveName = useAction((n: string) => api.updateMe(n), { success: "Profile updated", onSuccess: () => refresh() });
  const saveWs = useAction((n: string) => api.renameWorkspace(n), { success: "Workspace renamed", onSuccess: () => refresh() });
  const add = useAction(() => api.addMember(email.trim(), role), {
    invalidate: [["members"]],
    success: (m) => `${m.name} added to the workspace`,
    onSuccess: () => setEmail(""),
  });
  const remove = useAction((id: string) => api.removeMember(id), { invalidate: [["members"]], success: "Member removed" });

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Manage your profile, workspace and team." />

      <Panel title="Profile">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) saveName.mutate(name.trim());
          }}
        >
          <Field label="Name" className="flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Email" className="flex-1">
            <Input value={user?.email ?? ""} disabled />
          </Field>
          <Button type="submit" variant="outline" disabled={saveName.isPending || !name.trim() || name === user?.name}>
            Save
          </Button>
        </form>
        <div className="mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">Email, password, connected accounts and two-factor authentication are managed by Clerk.</p>
          <Button type="button" variant="outline" className="shrink-0" onClick={manageAccount}>
            <ShieldCheck /> Sign-in & security
          </Button>
        </div>
      </Panel>

      <Panel title="Workspace" description="Everyone in a workspace shares its datasets, models and reports.">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (wsName.trim()) saveWs.mutate(wsName.trim());
          }}
        >
          <Field label="Workspace name" className="flex-1">
            <Input value={wsName} onChange={(e) => setWsName(e.target.value)} disabled={!isAdmin} maxLength={120} />
          </Field>
          <Button type="submit" variant="outline" disabled={!isAdmin || saveWs.isPending || !wsName.trim() || wsName === workspace?.name}>
            Rename
          </Button>
        </form>

        <div className="mt-6">
          <div className="mb-2 text-xs font-medium text-muted-foreground">Members</div>
          <ul className="divide-y rounded-lg border">
            {members.data?.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                  {m.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {m.name} {m.id === user?.id && <span className="text-muted-foreground">(you)</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                </div>
                <span className="text-xs capitalize text-muted-foreground">{m.role}</span>
                {isAdmin && m.role !== "owner" && m.id !== user?.id && (
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => remove.mutate(m.id)} aria-label={`Remove ${m.name}`}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
            {members.isLoading && <li className="px-4 py-3 text-sm text-muted-foreground">Loading…</li>}
          </ul>
        </div>

        {isAdmin && (
          <form
            className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (!email.includes("@")) return toast.error("Enter a valid email");
              add.mutate(undefined);
            }}
          >
            <Field label="Add a teammate by email" hint="They need a DataPilot account first." className="flex-1">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" />
            </Field>
            <Select value={role} onValueChange={(v) => setRole(v as "member" | "admin")}>
              <SelectTrigger className="sm:w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">Member</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
              </SelectContent>
            </Select>
            <Button type="submit" disabled={add.isPending || !email}>
              {add.isPending ? <Loader2 className="animate-spin" /> : <UserPlus />} Add
            </Button>
          </form>
        )}
      </Panel>

      <Panel title="AI assistant">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
            <Bot className="h-4 w-4" />
          </div>
          <div className="text-sm">
            {system?.llm.available ? (
              <>
                <div className="font-medium">
                  Connected to <span className="capitalize">{system.llm.provider}</span>
                </div>
                <div className="text-muted-foreground">Model: {system.llm.model}. Used by the assistant and report narratives.</div>
              </>
            ) : (
              <>
                <div className="font-medium">Not connected</div>
                <div className="text-muted-foreground">
                  Analytics, predictions and reports work without AI. To enable the assistant, add an API key (for example <code>ANTHROPIC_API_KEY</code>) to the
                  server's <code>.env</code> file and restart it.
                </div>
              </>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="Appearance">
        <Field label="Theme" className="max-w-xs">
          <Select value={theme ?? "system"} onValueChange={setTheme}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">Match system</SelectItem>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="dark">Dark</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </Panel>
    </div>
  );
}
