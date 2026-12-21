import { lazy, memo, Suspense, useState } from "react";
import { Check, ChevronDown, CircleAlert, CircleStop, Terminal, X } from "lucide-react";
import { Button } from "react-aria-components";
import { formatToolInput, previewOf, turnEndText } from "./event-text.ts";
import type { ReplyItem } from "./transcript.ts";

const Markdown = lazy(() => import("./agent-markdown.ts").then(({ AgentMarkdown }) => ({ default: AgentMarkdown })));

export function AgentText({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
      <Markdown text={text} streaming={streaming} />
    </Suspense>
  );
}

export const EventItem = memo(function EventItem({ event, result }: ReplyItem) {
  switch (event.type) {
    case "text":
      return <AgentText text={event.text} />;
    case "tool-call":
      return <ToolDetails name={event.name} input={event.input} result={result} />;
    case "tool-result":
      return <ToolDetails name="Tool result" result={event} />;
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

type ToolDetailsProps = {
  name: string;
  input?: unknown;
  result?: ReplyItem["result"];
};

function ToolDetails({ name, input, result }: ToolDetailsProps) {
  const summary = toolSummary(input);
  return (
    <details className="group rounded-xl border border-line bg-panel text-[13px]">
      <summary className="flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-muted hover:bg-soft [&::-webkit-details-marker]:hidden">
        <Terminal size={16} />
        <span className="truncate font-medium text-ink">{name}</span>
        {summary && <span className="min-w-0 flex-1 truncate font-mono text-xs">{summary}</span>}
        <span className="ml-auto">
          {result && (result.isError
            ? <span className="flex items-center gap-1 text-danger"><X size={15} />Error</span>
            : <span className="flex text-success"><Check size={16} /><span className="sr-only">Succeeded</span></span>)}
        </span>
        <ChevronDown size={15} className="group-open:rotate-180" />
      </summary>
      {input !== undefined && <ToolContent label="Input" text={formatToolInput(input)} />}
      {result && <ToolContent label={result.isError ? "Error output" : "Output"} text={result.output} />}
    </details>
  );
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
