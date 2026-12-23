import { CircleStop } from "lucide-react";
import { Button } from "react-aria-components";
import type { AgentKind } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { Duration, Elapsed, Failure, stepRow } from "./event-item.tsx";
import { AgentImages, ImageCount } from "./image-strip.tsx";
import type { ReplyItem } from "./transcript.ts";
import { RunningDot } from "./ui.tsx";

type TaskLineProps = {
  item: ReplyItem;
  agent?: AgentKind;
  onOpen(subChatId: string): void;
};

export function TaskLine({ item: { event, taskEnd }, agent, onOpen }: TaskLineProps) {
  if (event.type !== "task-started") return null;
  const { agentName, subChatId, task, images = [], timestamp } = event;
  const madeImages = taskEnd?.images ?? [];
  return (
    <>
      <Button onPress={() => onOpen(subChatId)} className={`${stepRow} data-focus-visible:-outline-offset-2 data-hovered:bg-soft`}>
        <AgentLogo agent={agent} size={16} />
        <span className="max-w-[45%] shrink-0 truncate font-medium">#{agentName}</span>
        <span className="min-w-0 flex-1 truncate text-faint">{task.trim().split("\n", 1)[0]}</span>
        <ImageCount count={images.length} />
        <span className="ml-auto flex shrink-0 items-center gap-2.5 text-[13px] text-faint tabular-nums">
          <TaskStatus reason={taskEnd?.reason} />
          {taskEnd ? <Duration milliseconds={taskEnd.timestamp - timestamp} /> : <Elapsed since={timestamp} />}
        </span>
      </Button>
      {madeImages.length > 0 && <div className="mt-1 mb-2"><AgentImages names={madeImages} /></div>}
    </>
  );
}

function TaskStatus({ reason }: { reason?: "completed" | "stopped" | "failed" }) {
  if (reason === "failed") return <Failure label="Failed" />;
  if (reason === "completed") return <span className="sr-only">Finished</span>;
  if (reason === "stopped") return <span className="flex items-center gap-1"><CircleStop size={14} />Stopped</span>;
  return <RunningDot />;
}
