import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bot, ChevronDown, Info, Loader2, MessageSquarePlus, SendHorizonal, Trash2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { api, type ChatMessage } from "@/lib/api";
import { keys, useAction, useConversation, useConversations, useSystem } from "@/lib/queries";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { PageHeader, Skeleton } from "@/components/common";
import { ChartBody, DataTableView } from "@/components/charts/Chart";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

const TOOL_LABEL: Record<string, string> = {
  get_schema: "Read the column list",
  describe_column: "Profiled a column",
  aggregate: "Calculated totals",
  correlations: "Checked correlations",
  list_models: "Looked up trained models",
  predict: "Ran a prediction",
  forecast: "Ran a forecast",
};

function Message({ m }: { m: ChatMessage }) {
  if (m.role === "user")
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground">{m.content}</div>
      </div>
    );
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Bot className="h-4 w-4" />
      </div>
      <div className="min-w-0 max-w-[90%] flex-1 space-y-3">
        {m.steps && m.steps.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger className="group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground">
              <Wrench className="h-3 w-3" /> Ran {m.steps.length} calculation{m.steps.length > 1 ? "s" : ""} on your data
              <ChevronDown className="h-3 w-3 transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-2 space-y-1 rounded-md border bg-muted/40 p-2.5 text-xs">
                {m.steps.map((s, i) => (
                  <li key={i} className={cn("font-mono", s.is_error && "text-destructive")}>
                    <span className="font-sans font-medium">{TOOL_LABEL[s.tool] ?? s.tool}</span>{" "}
                    <span className="text-muted-foreground">{Object.keys(s.input).length ? JSON.stringify(s.input) : ""}</span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )}
        <div className="prose-chat text-foreground">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
        </div>
        {m.chart && m.chart.data?.length > 1 && (
          <div className="rounded-lg border bg-card p-3">
            <div className="mb-2 text-xs font-medium text-muted-foreground">{m.chart.title}</div>
            <ChartBody spec={m.chart} height={220} />
          </div>
        )}
        {m.table && m.table.rows.length > 0 && !m.chart && (
          <DataTableView spec={{ id: m.id, title: "", type: "bar", x: "", y: "", data: m.table.rows as Record<string, string | number | null>[] }} />
        )}
      </div>
    </div>
  );
}

function useSuggestions() {
  const ds = useCurrentDataset();
  return useMemo(() => {
    const cols = ds.profile.column_profiles;
    const nums = cols.filter((c) => c.semantic_type === "numeric");
    const metric = [/revenue|sales/i, /profit|amount|total|spend/i, /units|orders|quantity|score/i].map((re) => nums.find((c) => re.test(c.name))).find(Boolean) ?? nums[0];
    const dim = cols.find((c) => (c.semantic_type === "categorical" || c.semantic_type === "boolean") && c.unique <= 25);
    const date = cols.find((c) => c.semantic_type === "datetime");
    const out = ["Summarise this dataset in a few bullet points"];
    if (metric && dim) out.push(`Which ${dim.name} has the highest total ${metric.name}?`);
    if (metric && date) out.push(`How has ${metric.name} changed month by month?`);
    if (metric) out.push(`What is most strongly related to ${metric.name}?`);
    if (metric && date) out.push(`Forecast ${metric.name} for the next 3 months`);
    return out.slice(0, 4);
  }, [ds]);
}

export default function Assistant() {
  const ds = useCurrentDataset();
  const qc = useQueryClient();
  const { data: system } = useSystem();
  const convs = useConversations(ds.id);
  // `undefined` = nothing chosen yet (fall back to the most recent), `null` = explicitly a fresh chat.
  const [chosenId, setActiveId] = useState<string | null | undefined>(undefined);
  const activeId = chosenId === undefined ? (convs.data?.[0]?.id ?? null) : chosenId;
  const conv = useConversation(activeId);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const suggestions = useSuggestions();
  const del = useAction((id: string) => api.deleteConversation(id), {
    invalidate: [keys.conversations(ds.id)],
    onSuccess: () => setActiveId(null),
  });

  const messages = conv.data?.messages ?? [];
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pending]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || pending) return;
    setInput("");
    setPending(content);
    try {
      let id = activeId;
      if (!id) {
        const c = await api.createConversation(ds.id);
        id = c.id;
        setActiveId(id);
      }
      await api.sendMessage(id, content);
      await qc.invalidateQueries({ queryKey: keys.conversation(id) });
      qc.invalidateQueries({ queryKey: keys.conversations(ds.id) });
    } catch (e) {
      toast.error((e as Error).message);
      setInput(content);
    } finally {
      setPending(null);
    }
  };

  // A conversation is created lazily when the first message is sent.
  const newChat = () => setActiveId(null);

  return (
    <div>
      <PageHeader title="Assistant" description="Ask questions in plain English. The assistant answers by running real calculations on your data." />
      <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
        <aside className="hidden flex-col gap-2 lg:flex">
          <Button variant="outline" className="justify-start" onClick={newChat}>
            <MessageSquarePlus /> New conversation
          </Button>
          <div className="space-y-0.5">
            {convs.isLoading && <Skeleton className="h-10" />}
            {convs.data?.map((c) => (
              <div key={c.id} className={cn("group flex items-center rounded-md transition-colors hover:bg-muted", c.id === activeId && "bg-accent text-accent-foreground")}>
                <button className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => setActiveId(c.id)}>
                  <div className="truncate text-sm">{c.title}</div>
                  <div className="text-[11px] text-muted-foreground">{relativeTime(c.created_at)}</div>
                </button>
                <Button variant="ghost" size="icon" className="mr-1 h-7 w-7 opacity-0 group-hover:opacity-100" onClick={() => del.mutate(c.id)} aria-label="Delete conversation">
                  <Trash2 className="!h-3.5 !w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </aside>

        <section className="flex h-[calc(100vh-13rem)] min-h-[480px] flex-col rounded-lg border bg-card shadow-card">
          {system && !system.llm.available && (
            <div className="flex items-start gap-2 border-b bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              No AI provider is connected, so answers are limited to automatic insights. Add an API key on the server to unlock free-form questions.
            </div>
          )}
          <div ref={scrollRef} className="flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
            {messages.length === 0 && !pending ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
                  <Bot className="h-6 w-6" />
                </div>
                <h3 className="font-semibold">Ask anything about {ds.name}</h3>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">Totals, comparisons, trends, forecasts and predictions — the assistant shows exactly what it calculated.</p>
                <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
                  {suggestions.map((s) => (
                    <button key={s} onClick={() => send(s)} className="rounded-lg border bg-background px-3 py-2.5 text-left text-sm transition-colors hover:border-primary/40 hover:bg-muted/50">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((m) => (
                  <Message key={m.id} m={m} />
                ))}
                {pending && (
                  <>
                    <Message m={{ id: "pending", role: "user", content: pending, created_at: "" }} />
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-accent text-accent-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                      Analysing your data…
                    </div>
                  </>
                )}
              </>
            )}
          </div>
          <form
            className="border-t p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <div className="flex items-end gap-2 rounded-lg border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={1}
                placeholder="e.g. Which store had the best month last year?"
                className="max-h-40 min-h-[40px] resize-none border-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                maxLength={4000}
              />
              <Button type="submit" size="icon" disabled={!input.trim() || !!pending} aria-label="Send">
                <SendHorizonal />
              </Button>
            </div>
            <div className="mt-1.5 px-1 text-[11px] text-muted-foreground">Enter to send · Shift + Enter for a new line · Answers can be wrong — check important numbers.</div>
          </form>
        </section>
      </div>
    </div>
  );
}
