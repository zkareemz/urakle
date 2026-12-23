import { lazy, memo, Suspense, useEffect, useState, type ReactNode } from "react";
import { ChevronDown, CircleAlert, CircleStop } from "lucide-react";
import { Button } from "react-aria-components";
import { ErrorBoundary } from "./error-boundary.tsx";
import { formatDuration, formatToolInput, previewOf, turnEndText } from "./event-text.ts";
import { AgentImages, ImageCount } from "./image-strip.tsx";
import type { ReplyItem } from "./transcript.ts";
import { RunningDot } from "./ui.tsx";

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

export const EventItem = memo(function EventItem({ event, result, images }: ReplyItem) {
  switch (event.type) {
    case "text":
      return <AgentText text={event.text} />;
    case "task-started":
      return null;
    case "tool-call":
    case "tool-result":
      return <ToolList items={[{ event, result, images }]} />;
    case "images":
      return <AgentImages names={images ?? event.images} />;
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

type ToolListProps = { items: ReplyItem[]; running?: boolean; renderTask?(item: ReplyItem): ReactNode };

export const stepRow = "-mx-3 flex min-h-8 w-[calc(100%+1.5rem)] items-center gap-2.5 rounded-lg px-3 py-1 text-left text-sm transition-colors";

export const ToolList = memo(function ToolList({ items, running = false, renderTask }: ToolListProps) {
  return (
    <div>
      {items.map((item, index) => {
        const { event, result, images } = item;
        if (event.type === "task-started") return <div key={event.seq} className="enter">{renderTask?.(item)}</div>;
        if (event.type === "tool-result") return <ToolDetails key={event.seq} name="Tool result" result={event} images={images} />;
        if (event.type !== "tool-call") return null;
        const isRunning = running && result === undefined && index === items.length - 1;
        return (
          <ToolDetails
            key={event.seq}
            name={event.name}
            input={event.input}
            result={result}
            images={images}
            startedAt={event.timestamp}
            running={isRunning}
          />
        );
      })}
    </div>
  );
}, (before, after) => before.renderTask === after.renderTask && before.running === after.running &&
  before.items.length === after.items.length &&
  before.items.every((item, index) => {
    const next = after.items[index];
    return item.event === next?.event && item.result === next.result && item.taskEnd === next.taskEnd &&
      item.images?.length === next.images?.length;
  }));

type ToolDetailsProps = {
  name: string;
  input?: unknown;
  result?: ReplyItem["result"];
  images?: string[];
  startedAt?: number;
  running?: boolean;
};

function ToolDetails({ name, input, result, images = [], startedAt, running = false }: ToolDetailsProps) {
  const summary = toolSummary(input);
  return (
    <details className="group enter">
      <summary className={`${stepRow} hover:bg-soft [&::-webkit-details-marker]:hidden`}>
        <span className="shrink-0 truncate font-medium">{name}</span>
        {summary && <span className="min-w-0 truncate font-mono text-[13px] text-faint">{summary}</span>}
        <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-faint opacity-0 transition group-open:rotate-180 group-open:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100" />
        <span className="ml-auto flex shrink-0 items-center gap-2.5 text-[13px] text-faint tabular-nums">
          <ImageCount count={images.length} />
          {running && <RunningDot />}
          {result && (result.isError ? <Failure label="Failed" /> : <span className="sr-only">Succeeded</span>)}
          {startedAt !== undefined && (result
            ? <Duration milliseconds={result.timestamp - startedAt} />
            : running && <Elapsed since={startedAt} />)}
        </span>
      </summary>
      {input !== undefined && <ToolContent label="Input" text={formatToolInput(input)} />}
      {result && <ToolContent label={result.isError ? "Error output" : "Output"} text={result.output} />}
      {images.length > 0 && <div className="mt-1 mb-2"><AgentImages names={images} /></div>}
    </details>
  );
}

export function Failure({ label }: { label: string }) {
  return <span className="text-danger">{label}</span>;
}

export function Duration({ milliseconds }: { milliseconds: number }) {
  return milliseconds < 500 ? null : formatDuration(milliseconds);
}

export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return formatDuration(now - since);
}

function ToolContent({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-1 mb-2 rounded-xl bg-soft px-4 py-3">
      <p className="mb-1 text-xs text-faint">{label}</p>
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
