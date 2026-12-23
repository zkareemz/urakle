import { lazy, memo, Suspense, useState, type ReactNode } from "react";
import { Check, ChevronDown, CircleAlert, CircleStop, Terminal, X } from "lucide-react";
import { Button } from "react-aria-components";
import { ErrorBoundary } from "./error-boundary.tsx";
import { formatToolInput, previewOf, turnEndText } from "./event-text.ts";
import type { ReplyItem } from "./transcript.ts";

const Markdown = lazy(() => import("./agent-markdown.ts").then(({ AgentMarkdown }) => ({ default: AgentMarkdown })));

export function AgentText({ text, streaming }: { text: string; streaming?: boolean }) {
  const plainText = <p className="whitespace-pre-wrap">{text}</p>;
  return (
    <ErrorBoundary fallback={plainText}>
      <Suspense fallback={plainText}>
        <Markdown text={text} streaming={streaming} />
      </Suspense>
    </ErrorBoundary>
  );
}

export const EventItem = memo(function EventItem({ event, result }: ReplyItem) {
  switch (event.type) {
    case "text":
      return <AgentText text={event.text} />;
    case "task-started":
      return null;
    case "tool-call":
    case "tool-result":
      return <ToolList items={[{ event, result }]} />;
    case "error":
      return <ErrorMessage text={event.message} />;
    case "turn-end": {
      const text = turnEndText(event);
      if (!text) return null;
      if (event.reason === "failed") return <ErrorMessage text={text} />;
      return <p className="flex items-center gap-2 text-sm text-muted"><CircleStop size={16} />{text}</p>;
    }
  }
});

function toolSummary(input: unknown): string | undefined {
  const value = input && typeof input === "object"
    ? Object.values(input).find((part) => typeof part === "string")
    : input;
  if (typeof value === "string") return value.split("\n", 1)[0]?.slice(0, 120);
}

type ToolListProps = { items: ReplyItem[]; renderTask?(item: ReplyItem): ReactNode };

export const ToolList = memo(function ToolList({ items, renderTask }: ToolListProps) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel text-[13px]">
      {items.map((item) => {
        const { event, result } = item;
        if (event.type === "task-started") return <div key={event.seq}>{renderTask?.(item)}</div>;
        if (event.type === "tool-result") return <ToolDetails key={event.seq} name="Tool result" result={event} />;
        if (event.type !== "tool-call") return null;
        return <ToolDetails key={event.seq} name={event.name} input={event.input} result={result} />;
      })}
    </div>
  );
}, (before, after) => before.renderTask === after.renderTask && before.items.length === after.items.length &&
  before.items.every((item, index) => {
    const next = after.items[index];
    return item.event === next?.event && item.result === next.result && item.taskEnd === next.taskEnd;
  }));

type ToolDetailsProps = {
  name: string;
  input?: unknown;
  result?: ReplyItem["result"];
};

function ToolDetails({ name, input, result }: ToolDetailsProps) {
  const summary = toolSummary(input);
  return (
    <details className="group">
      <summary className="flex items-center gap-2.5 px-3.5 py-2 text-muted -outline-offset-2 hover:bg-soft [&::-webkit-details-marker]:hidden">
        <Terminal size={16} />
        <span className="truncate font-medium text-ink">{name}</span>
        {summary && <span className="min-w-0 flex-1 truncate font-mono text-xs">{summary}</span>}
        <span className="ml-auto">
          {result && (result.isError
            ? <Failure label="Error" />
            : <Success label="Succeeded" />)}
        </span>
        <ChevronDown size={15} className="group-open:rotate-180" />
      </summary>
      {input !== undefined && <ToolContent label="Input" text={formatToolInput(input)} />}
      {result && <ToolContent label={result.isError ? "Error output" : "Output"} text={result.output} />}
    </details>
  );
}

export function Failure({ label }: { label: string }) {
  return <span className="flex items-center gap-1 text-danger"><X size={15} />{label}</span>;
}

export function Success({ label }: { label: string }) {
  return <span className="flex text-success"><Check size={16} /><span className="sr-only">{label}</span></span>;
}

function ToolContent({ label, text }: { label: string; text: string }) {
  return (
    <div className="border-t border-line px-4 py-3">
      <p className="mb-1 text-xs font-medium text-muted">{label}</p>
      <pre className="max-h-80 overflow-auto text-xs leading-5 whitespace-pre-wrap">{text}</pre>
    </div>
  );
}

function ErrorMessage({ text }: { text: string }) {
  const [showsAll, setShowsAll] = useState(false);
  const preview = previewOf(text);
  return (
    <div className="flex items-start gap-2 rounded-xl bg-danger-soft p-3 text-sm text-danger">
      <CircleAlert className="mt-0.5" size={16} />
      <div className="min-w-0 whitespace-pre-wrap">
        {showsAll || preview === text ? text : `${preview}…`}
        {preview !== text && (
          <Button className="mt-2 block font-medium underline" aria-expanded={showsAll} onPress={() => setShowsAll(!showsAll)}>
            {showsAll ? "Show less" : "Show all"}
          </Button>
        )}
      </div>
    </div>
  );
}
