import type { NamedAgent } from "@urakle/protocol";
import { defaultWaitLimitMs } from "./tasks.ts";

export type AgentHelper = {
  command(chatId: string): string;
};

const mention = /(?<![\w#])#([a-z][a-z0-9_-]*)/g;
const safeArgument = /^[\w@%+=:,./-]+$/;
const longestCommandSeconds = defaultWaitLimitMs / 1000 + 10;
const shellTimeLimitSeconds = longestCommandSeconds + 10;

export function agentHelper(
  path: string,
  serverUrl: () => string,
  platform: NodeJS.Platform = process.platform,
): AgentHelper {
  const quote = platform === "win32" ? doubleQuoted : singleQuoted;
  return {
    command: (chatId) => [process.execPath, path, "--server", serverUrl(), "--chat", chatId].map(quote).join(" "),
  };
}

export function agentNote(agents: NamedAgent[], command: string): string {
  return `<urakle-agents>
This note is from urakle, the app this chat runs in. The user has set up named agents that can work on tasks for you in the same working folder:
${agents.map(agentLine).join("\n")}
In a message, a skill or a file, #name means one of these agents. Use one only when the user, a skill or a workflow you were told to follow asks for it. Never use one on your own initiative.
Use them only through these shell commands. Each can take up to ${longestCommandSeconds} seconds, so allow at least ${shellTimeLimitSeconds} seconds. Write each command out in full, as shown here: kept in a variable, it fails in some shells.

Give an agent new work and get its result:
${command} run <name> <<'TASK'
<the task, with everything the agent needs to know>
TASK

Give follow-up work (changes, additions, fixes or questions about earlier work) to the agent that did that work, by the id of its task:
${command} run <name> --continue <taskId> <<'TASK'
<the follow-up>
TASK

- Every task has an id, shown when you give it and in its result. An agent does not see this conversation, but with --continue it remembers that task and the ones before it.
- An agent does not see the images of this conversation. When its task is about an image that the user sent, give it the image itself, not your description of it: ${command} run <name> --image <image> <<'TASK'
  For several images, repeat --image. This works for every image in this chat, also together with --continue, which remembers the images that the agent already got. The image names come with the user's message.
- For any other image file, such as one that you or an agent made, write its full path in the task instead.
- When several agents did the earlier work, continue each of them with its own task id, also when one name did several parts. Do not start new ones for it.
- Use --new after <name> only for an independent look, without any memory, or for extra work at the same time. Without --new and --continue, the agent continues its latest work in this chat.
- To run several tasks at the same time, add --no-wait to each command, then wait for all of them with one command.
- If a task is still running, or was started with --no-wait, get its result with: ${command} wait <taskId> [<taskId> ...]
- Repeat the wait command until every task has ended. Do this before you finish your reply.
- An agent that needs an answer ends its task with a question. Answer it with --continue and its task id. If you do not know the answer, ask the user in your reply, and pass the user's answer on with --continue.
- To see the agents, the names of all images in this chat and the ids of earlier tasks: ${command} list
</urakle-agents>`;
}

export function imageNote(images: string[]): string {
  return `<urakle-images>
This note is from urakle. The names of the images in this message, in order: ${images.join(", ")}
Use a name only to give the image to a named agent, by adding --image <name> after the agent's name in the run command.
</urakle-images>`;
}

export function mentionsAgent(prompt: string, agents: NamedAgent[]): boolean {
  const names = new Set(agents.map(({ name }) => name));
  return [...prompt.matchAll(mention)].some(([, name = ""]) => names.has(name));
}

function agentLine({ name, description }: NamedAgent): string {
  return description === undefined ? `- #${name}` : `- #${name}: ${description.replace(/\s+/g, " ")}`;
}

function singleQuoted(argument: string): string {
  return safeArgument.test(argument) ? argument : `'${argument.replaceAll("'", `'\\''`)}'`;
}

function doubleQuoted(argument: string): string {
  return safeArgument.test(argument) ? argument : `"${argument}"`;
}
