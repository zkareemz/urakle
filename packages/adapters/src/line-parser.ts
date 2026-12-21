import type { AgentEventBody } from "@urakle/protocol";
import type { AgentParser } from "./adapter.ts";

export type LineReader = (line: string) => AgentEventBody[] | undefined;

export function createLineParser(agentName: string, readLine: LineReader): AgentParser {
  let output: "none" | "unrecognized" | "settled" = "none";

  return {
    push(line) {
      if (line.trim() === "") return [];
      const events = readLine(line);
      if (events) output = "settled";
      else if (output === "none") output = "unrecognized";
      return events ?? [];
    },
    flush(outcome) {
      if (output !== "unrecognized" || outcome?.stoppedByUser) return [];
      output = "settled";
      const message = `urakle did not understand any of ${agentName}'s output. Its output format may have changed.`;
      return [{ type: "error", message }];
    },
  };
}
