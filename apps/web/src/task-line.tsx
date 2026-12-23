import { useEffect, useState } from "react";
import { Bot, ChevronRight, CircleStop, LoaderCircle } from "lucide-react";
import { Button } from "react-aria-components";
import { formatDuration } from "./event-text.ts";
import { Failure, Success } from "./event-item.tsx";
import type { ReplyItem } from "./transcript.ts";

type TaskLineProps = {
  item: ReplyItem;
  onOpen(subChatId: string): void;
};

export function TaskLine({ item: { event, taskEnd }, onOpen }: TaskLineProps) {
  if (event.type !== "task-started") return null;
  const { agentName, subChatId, task, timestamp } = event;
  return (
    <Button
      onPress={() => onOpen(subChatId)}
      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-muted data-focus-visible:-outline-offset-2 data-hovered:bg-soft"
    >
      <Bot size={16} />
      <span className="max-w-[45%] shrink-0 truncate font-medium text-ink">#{agentName}</span>
      <span className="min-w-0 flex-1 truncate text-xs">{task.trim().split("\n", 1)[0]}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2 text-xs tabular-nums">
        {taskEnd ? formatDuration(taskEnd.timestamp - timestamp) : <Elapsed since={timestamp} />}
        <TaskStatus reason={taskEnd?.reason} />
      </span>
      <ChevronRight size={15} />
    </Button>
  );
}

function TaskStatus({ reason }: { reason?: "completed" | "stopped" | "failed" }) {
  if (reason === "failed") return <Failure label="Failed" />;
  if (reason === "completed") return <Success label="Finished" />;
  if (reason === "stopped") return <span className="flex items-center gap-1"><CircleStop size={15} />Stopped</span>;
  return (
    <span>
      <LoaderCircle size={15} className="motion-safe:animate-spin" />
      <span className="sr-only">Running</span>
    </span>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return formatDuration(now - since);
}
