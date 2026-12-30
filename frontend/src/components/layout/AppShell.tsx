import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { useTheme } from "next-themes";
import {
  Check,
  ChevronsUpDown,
  Database,
  Home,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings as SettingsIcon,
  Sun,
  Upload,
  UserCog,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { useDataset, useDatasets } from "@/lib/queries";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Logo } from "@/components/common";
import { DATASET_NAV } from "@/components/layout/nav";
import { UploadProvider, useUpload } from "@/components/layout/UploadDialog";

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function WorkspaceSwitcher() {
  const { workspace, workspaces, switchWorkspace, refresh } = useAuth();
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-xs font-semibold text-primary">
            {initials(workspace?.name ?? "W")}
          </div>
          <div className="grid flex-1 text-left leading-tight">
            <span className="truncate text-sm font-medium">{workspace?.name}</span>
            <span className="truncate text-xs capitalize text-muted-foreground">{workspace?.role}</span>
          </div>
          <ChevronsUpDown className="ml-auto h-4 w-4 text-muted-foreground" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" align="start">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
        {workspaces.map((w) => (
          <DropdownMenuItem
            key={w.id}
            onClick={() => {
              switchWorkspace(w.id);
              navigate("/app");
            }}
          >
            <span className="truncate">{w.name}</span>
            {w.id === workspace?.id && <Check className="ml-auto h-4 w-4" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={async () => {
            const name = window.prompt("Name your new workspace");
            if (!name?.trim()) return;
            try {
              const ws = await api.createWorkspace(name.trim());
              await refresh();
              switchWorkspace(ws.id);
              navigate("/app");
              toast.success(`Created ${ws.name}`);
            } catch (e) {
              toast.error((e as Error).message);
            }
          }}
        >
          <Plus className="h-4 w-4" /> New workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu() {
  const { user, logout, manageAccount } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  if (!user) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initials(user.name)}</div>
          <div className="grid flex-1 text-left leading-tight">
            <span className="truncate text-sm font-medium">{user.name}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email}</span>
          </div>
          <ChevronsUpDown className="ml-auto h-4 w-4 text-muted-foreground" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56" side="top" align="start">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
        {(
          [
            ["light", Sun, "Light"],
            ["dark", Moon, "Dark"],
            ["system", Monitor, "System"],
          ] as const
        ).map(([value, Icon, label]) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            <Icon className="h-4 w-4" /> {label}
            {theme === value && <Check className="ml-auto h-4 w-4" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/app/settings")}>
          <SettingsIcon className="h-4 w-4" /> Settings
        </DropdownMenuItem>
        <DropdownMenuItem onClick={manageAccount}>
          <UserCog className="h-4 w-4" /> Manage account
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void logout()}>
          <LogOut className="h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AppSidebar() {
  const match = useMatch("/app/datasets/:datasetId/*");
  const datasetId = match?.params.datasetId;
  const { pathname } = useLocation();
  const { data: datasets } = useDatasets();
  const current = datasets?.find((d) => d.id === datasetId);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="gap-3">
        <Link to="/app" className="px-2 pt-1 group-data-[collapsible=icon]:px-0">
          <Logo className="group-data-[collapsible=icon]:[&>span]:hidden" />
        </Link>
        <SidebarMenu>
          <SidebarMenuItem>
            <WorkspaceSwitcher />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={pathname === "/app"} tooltip="Home">
                  <NavLink to="/app" end>
                    <Home /> <span>Home</span>
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={pathname === "/app/datasets"} tooltip="Datasets">
                  <NavLink to="/app/datasets" end>
                    <Database /> <span>Datasets</span>
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {datasetId && (
          <SidebarGroup>
            <SidebarGroupLabel className="truncate">{current?.name ?? "Dataset"}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {DATASET_NAV.map((item) => {
                  const to = `/app/datasets/${datasetId}${item.to ? `/${item.to}` : ""}`;
                  const active = item.to ? pathname.startsWith(to) : pathname === to;
                  return (
                    <SidebarMenuItem key={item.label}>
                      <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                        <NavLink to={to} end={!item.to}>
                          <item.icon /> <span>{item.label}</span>
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {!datasetId && datasets && datasets.length > 0 && (
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>Recent datasets</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {datasets.slice(0, 6).map((d) => (
                  <SidebarMenuItem key={d.id}>
                    <SidebarMenuButton asChild>
                      <NavLink to={`/app/datasets/${d.id}`}>
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" />
                        <span>{d.name}</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={pathname === "/app/settings"} tooltip="Settings">
              <NavLink to="/app/settings">
                <SettingsIcon /> <span>Settings</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function CommandMenu({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const navigate = useNavigate();
  const { data: datasets } = useDatasets();
  const upload = useUpload();
  const match = useMatch("/app/datasets/:datasetId/*");
  const datasetId = match?.params.datasetId;
  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };
  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Search datasets and pages…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem
            onSelect={() => {
              setOpen(false);
              upload.open();
            }}
          >
            <Upload className="h-4 w-4" /> Upload dataset
          </CommandItem>
          <CommandItem onSelect={() => go("/app")}>
            <Home className="h-4 w-4" /> Home
          </CommandItem>
          <CommandItem onSelect={() => go("/app/settings")}>
            <SettingsIcon className="h-4 w-4" /> Settings
          </CommandItem>
        </CommandGroup>
        {datasetId && (
          <CommandGroup heading="This dataset">
            {DATASET_NAV.map((n) => (
              <CommandItem key={n.label} onSelect={() => go(`/app/datasets/${datasetId}${n.to ? `/${n.to}` : ""}`)}>
                <n.icon className="h-4 w-4" /> {n.label}
                <span className="ml-2 truncate text-xs text-muted-foreground">{n.description}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {datasets && datasets.length > 0 && (
          <CommandGroup heading="Datasets">
            {datasets.map((d) => (
              <CommandItem key={d.id} value={`dataset ${d.name}`} onSelect={() => go(`/app/datasets/${d.id}`)}>
                <Database className="h-4 w-4" /> {d.name}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

function Breadcrumbs() {
  const match = useMatch("/app/datasets/:datasetId/*");
  const datasetId = match?.params.datasetId;
  const { pathname } = useLocation();
  const { data } = useDataset(datasetId ?? "");
  const sub = datasetId ? pathname.split(`/app/datasets/${datasetId}`)[1]?.split("/")[1] ?? "" : "";
  const section = datasetId ? (DATASET_NAV.find((n) => n.to === sub)?.label ?? "Overview") : null;
  const top = pathname.startsWith("/app/settings") ? "Settings" : pathname.startsWith("/app/datasets") ? "Datasets" : "Home";
  return (
    <nav className="flex min-w-0 items-center gap-1.5 text-sm">
      <Link to={top === "Datasets" ? "/app/datasets" : pathname} className={datasetId ? "text-muted-foreground hover:text-foreground" : "font-medium"}>
        {top}
      </Link>
      {datasetId && (
        <>
          <span className="text-muted-foreground">/</span>
          <Link to={`/app/datasets/${datasetId}`} className="truncate text-muted-foreground hover:text-foreground">
            {data?.name ?? "…"}
          </Link>
          <span className="text-muted-foreground">/</span>
          <span className="truncate font-medium">{section}</span>
        </>
      )}
    </nav>
  );
}

function TopBar({ onSearch }: { onSearch: () => void }) {
  const upload = useUpload();
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 h-5" />
      <Breadcrumbs />
      <div className="ml-auto flex items-center gap-2">
        <Button variant="outline" size="sm" className="hidden w-56 justify-start text-muted-foreground md:inline-flex" onClick={onSearch}>
          <Search /> Search…
          <kbd className="ml-auto rounded border bg-muted px-1.5 text-[10px] font-medium">Ctrl K</kbd>
        </Button>
        <Button variant="ghost" size="icon" className="md:hidden" onClick={onSearch} aria-label="Search">
          <Search />
        </Button>
        <Button size="sm" onClick={upload.open}>
          <Upload /> <span className="hidden sm:inline">Upload</span>
        </Button>
      </div>
    </header>
  );
}

function ShellInner() {
  const [cmd, setCmd] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmd((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 overflow-x-clip">
        <TopBar onSearch={() => setCmd(true)} />
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </SidebarInset>
      <CommandMenu open={cmd} setOpen={setCmd} />
    </SidebarProvider>
  );
}

export default function AppShell() {
  return (
    <UploadProvider>
      <ShellInner />
    </UploadProvider>
  );
}
