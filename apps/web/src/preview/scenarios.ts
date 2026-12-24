import type {
  Chat,
  ChatEventBody,
  ListedCustomProfile,
  NamedAgent,
  ProfileSummary,
  SupportedAgent,
} from "@urakle/protocol";
import { initialState, reduce, type AppState } from "../chat-state.ts";

export type Scenario = {
  id: string;
  label: string;
  state: AppState;
  initialFormOpen?: boolean;
  initialSettingsOpen?: boolean;
  initialDraft?: string;
};

const profiles: ProfileSummary[] = [
  {
    id: "default", label: "Claude Code", agent: "claude",
    models: [
      { id: "opus", label: "Opus 4.6", effortLevels: ["low", "medium", "high", "max"], isDefault: true },
      { id: "sonnet", label: "Sonnet", effortLevels: ["low", "medium", "high"] },
    ],
    limits: { hourly: { hours: 5, usedPercent: 32 }, weekly: { usedPercent: 61 } },
  },
  {
    id: "review", label: "Codex", agent: "codex",
    models: [
      { id: "gpt-5.4", label: "GPT-5.4", effortLevels: ["low", "medium", "high"], defaultEffort: "high", isDefault: true },
    ],
    limits: { hourly: { hours: 5, usedPercent: 84 }, weekly: { usedPercent: 46 } },
  },
  {
    id: "research", label: "Antigravity", agent: "agy",
    models: [
      { id: "gemini-4-neon", label: "Gemini Neon", effortLevels: ["high", "xhigh", "medium", "low"] },
      { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
    ],
    limits: {
      groups: [
        { name: "Gemini Models", hourly: { hours: 5, usedPercent: 18 }, weekly: { usedPercent: 25 } },
        { name: "Claude and GPT models", hourly: { hours: 5, usedPercent: 0 }, weekly: { usedPercent: 12 } },
      ],
    },
  },
  {
    id: "tools", label: "OpenCode", agent: "opencode",
    limits: { hourly: { hours: 1, usedPercent: 52 }, weekly: { usedPercent: 36 } },
  },
];

const agents: NamedAgent[] = [
  { id: "implement", name: "claude-implementer", profileId: "default", model: "sonnet", effort: "medium" },
  {
    id: "reviewer", name: "claude-review", profileId: "default", model: "opus", effort: "high",
    description: "Reviews changes for bugs and missing tests.",
    instructions: "Review only. Never edit files. List findings by severity.",
  },
  { id: "docs", name: "docs-writer", profileId: "gone", description: "Keeps the guides up to date." },
];

const supportedAgents: SupportedAgent[] = [
  { kind: "claude", label: "Claude Code", takesConfigFolder: true },
  { kind: "codex", label: "Codex", takesConfigFolder: true },
  { kind: "agy", label: "agy" },
  { kind: "opencode", label: "OpenCode" },
];

const customProfiles: ListedCustomProfile[] = [
  { id: "claude-work", label: "Work account", agent: "claude", configFolder: "/home/sam/.claude-work" },
  {
    id: "codex-nightly", label: "Codex nightly", agent: "codex", binaryPath: "/opt/nightly/codex",
    problem: "its program is missing or is not an executable file: /opt/nightly/codex",
  },
];

function workspace(): AppState {
  const open = reduce(initialState(), { type: "connection", status: "open" });
  return reduce(open, {
    type: "server",
    message: {
      type: "init",
      version: 4,
      profiles,
      chats: [],
      agents,
      customProfiles,
      supportedAgents,
      serverStartedAt: Date.now() - 5_025_000,
      folderPicker: true,
      defaultWorkingFolder: "/work/atlas",
    },
  });
}

const previewStart = Date.now() - 60_000;

function addChat(state: AppState, chat: Chat, events: ChatEventBody[]): AppState {
  const chatId = chat.id;
  state = reduce(state, { type: "server", message: { type: "chat", chat } });
  state = reduce(state, { type: "server", message: { type: "history", chatId, events: [] } });
  let seq = 0;
  for (const body of events) {
    if (body.type !== "text-delta" && body.type !== "status") seq++;
    const selection = body.type === "user" ? { model: chat.model, effort: chat.effort } : {};
    const event = { ...body, ...selection, chatId, seq, timestamp: previewStart + seq * 1000 };
    state = reduce(state, { type: "server", message: { type: "event", event } });
  }
  return state;
}

const project: Chat = {
  id: "search",
  title: "Keep search filters on refresh",
  workingFolder: "/work/atlas",
  profileId: "default",
  model: "opus",
  effort: "medium",
  status: "idle",
};

const completed: ChatEventBody = { type: "turn-end", reason: "completed", exitCode: 0 };
const conversation: ChatEventBody[] = [
  { type: "user", prompt: "Why do the filters disappear when I refresh the search page?" },
  { type: "session", sessionId: "example-session" },
  { type: "tool-call", name: "Read", callId: "read", input: { file: "src/search.ts", lines: [12, 13] } },
  { type: "tool-result", callId: "read", output: "const filters = new Set()\nconst page = 1", isError: false },
  { type: "tool-call", name: "Search", callId: "search", input: { pattern: "filters", path: "src" } },
  { type: "tool-result", callId: "search", output: "src/search.ts:12\nsrc/search-bar.ts:40", isError: false },
  { type: "text", text: "The page stores filters in memory. A refresh creates an empty set. We can save them in the URL so shared links work too." },
  completed,
  { type: "user", prompt: "Do that and add a test.\nMake sure Back restores the previous filters." },
  { type: "text", messageId: "partial", text: "I’ll save the filters in local storage." },
  { type: "text-replaced", messageIds: ["partial"] },
  { type: "text", text: "I’ll use the query string and listen for history changes." },
  { type: "tool-call", name: "Edit", callId: "edit", input: { file: "src/search.ts" } },
  { type: "tool-result", callId: "edit", output: "Updated src/search.ts", isError: false },
  { type: "tool-call", name: "Run", callId: "test", input: "pnpm test search" },
  { type: "tool-result", callId: "test", output: "PASS search.test.ts\n  ✓ restores filters on reload\n  ✓ restores filters on back", isError: false },
  { type: "text", text: "Filters now survive a refresh. Back and Forward restore earlier selections, and clearing all filters removes them from the URL. Both tests passed." },
  completed,
];

const empty = workspace();
const blank = addChat(empty, { ...project, id: "blank", title: "", workingFolder: "/work/notebook" }, []);
const review: Chat = {
  ...project,
  id: "review",
  title: "Review keyboard navigation",
  profileId: "review",
  model: "gpt-5.4",
  effort: "high",
  status: "running",
};
const reviewing = addChat(blank, review, [
  { type: "user", prompt: "Check tab order and focus when closing the settings dialog." },
  { type: "text", text: "I’ll trace where focus moves after the dialog closes." },
  { type: "text-delta", text: "The **close button** removes the dialog, " },
  { type: "text-delta", text: "but focus currently returns to **the first" },
]);

function projectChat(events: ChatEventBody[], status: Chat["status"] = "idle"): AppState {
  return addChat({ ...reviewing, selectedChatId: project.id }, { ...project, status }, events);
}

const selected = projectChat(conversation);
const markdown = projectChat([
  { type: "user", prompt: "How do I keep the filters when I refresh?" },
  {
    type: "text",
    text: [
      "## Save filters in the URL",
      "",
      "Use **one query parameter per filter**. Read it with `URLSearchParams` when the page loads.",
      "",
      "1. Read the current URL.",
      "2. Update the filter and save it without reloading the page.",
      "",
      "```ts",
      "function setFilter(key: string, value: string) {",
      "  const url = new URL(location.href);",
      "  url.searchParams.set(key, value);",
      '  history.replaceState(null, "", url);',
      "}",
      "```",
      "",
      "| Action | Result |",
      "| --- | --- |",
      "| Refresh | Restores the selected filters |",
      "| Share the link | Opens the same filtered view |",
      "",
      "> Use `pushState` if each change should create a Back button entry.",
    ].join("\n"),
  },
  completed,
]);
const running = projectChat([
  { type: "user", prompt: "Run the full test suite." },
  { type: "tool-call", name: "Run", callId: "suite", input: "pnpm test" },
], "running");

const retrying = projectChat([
  { type: "user", prompt: "Check the latest test results." },
  { type: "status", message: "Connection interrupted. Retrying… 2 of 5" },
], "running");

const stopped = projectChat([
  { type: "user", prompt: "Run the integration tests." },
  { type: "text", text: "I’ll start with the search tests." },
  { type: "turn-end", reason: "stopped", exitCode: null },
]);

const failed = projectChat([
  { type: "user", prompt: "Build the search index." },
  { type: "tool-call", name: "Run", callId: "build", input: "pnpm build:index" },
  { type: "tool-result", callId: "build", output: "Missing input file: data/places.json", isError: true },
  { type: "error", message: "Index build stopped.\nNo data source found.\nSearched in:\n  data/places.json\n  data/places.csv\n  cache/places.json\nRun the import before building the index." },
  { type: "turn-end", reason: "failed", exitCode: 1, errorText: "Could not load places." },
]);

function subChat(state: AppState, agentName: string, chat: Partial<Chat>, events: ChatEventBody[]): AppState {
  const { id = agentName } = chat;
  const parent = { chatId: project.id, agentName };
  return addChat(state, { ...project, model: "opus", effort: "high", status: "idle", ...chat, id, parent }, events);
}

const reviewTask = "Review the uncommitted changes to the search filters.\nReport bugs and missing tests.";
const reviewConversation: ChatEventBody[] = [
  { type: "user", prompt: reviewTask, origin: "main-agent" },
  { type: "tool-call", name: "Run", callId: "diff", input: "git diff" },
  { type: "tool-result", callId: "diff", output: "src/search.ts | 24 ++++++++++----", isError: false },
  { type: "text", text: "**High:** Back keeps filters that were cleared. `popstate` never removes missing keys.\n\n**Low:** No test covers an empty query string." },
  completed,
];
const delegated = subChat(
  subChat(
    projectChat([
      { type: "user", prompt: "Use #claude-review to review the changes and give its feedback to #claude-implementer to fix them." },
      { type: "text", text: "I’ll start with the review." },
      { type: "tool-call", name: "Shell", callId: "run", input: "urakle-agent run claude-review", delegation: true },
      { type: "task-started", taskId: "t1", agentName: "claude-review", subChatId: "claude-review", task: reviewTask },
      { type: "task-ended", taskId: "t1", reason: "completed" },
      { type: "tool-result", callId: "run", output: "Task t1 of #claude-review finished.", isError: false },
      { type: "text", text: "The review found two issues. I’ll hand them over." },
      { type: "task-started", taskId: "t2", agentName: "claude-implementer", subChatId: "claude-implementer", task: "Fix the two findings below and run the tests." },
      { type: "task-started", taskId: "t3", agentName: "docs-writer", subChatId: "docs-writer", task: "Describe the new URL parameters in the search guide." },
    ], "running"),
    "claude-review", { title: "Review the uncommitted changes to the search filters." }, reviewConversation,
  ),
  "claude-implementer", { title: "Fix the two findings below and run the tests.", model: "sonnet", effort: "medium", status: "running" }, [
    { type: "user", prompt: "Fix the two findings below and run the tests.", origin: "main-agent" },
    { type: "tool-call", name: "Edit", callId: "fix", input: { file: "src/search.ts" } },
  ],
);
const named = "a-long-name-for-an-agent-that-reviews-it";
const manyAgents: AppState = {
  ...selected,
  agents: [...agents, { id: "long", name: named, profileId: "research", model: "gemini-pro-orchestrator" }, { id: "plain", name: "plain", profileId: "tools" }],
};
const parallel = subChat(delegated, "docs-writer", { title: "Describe the new URL parameters", profileId: "review", model: "gpt-5.4", status: "running" }, [
  { type: "user", prompt: "Describe the new URL parameters in the search guide.", origin: "main-agent" },
]);
const failedTask = subChat(
  projectChat([
    { type: "user", prompt: "Ask #claude-review and #docs-writer to look at the changes." },
    { type: "task-started", taskId: "t1", agentName: "claude-review", subChatId: "claude-review", task: reviewTask },
    { type: "task-started", taskId: "t2", agentName: "docs-writer", subChatId: "claude-review", task: "Check the guides." },
    { type: "task-ended", taskId: "t1", reason: "failed", errorText: "The agent was signed out." },
    { type: "text", text: "I’ll report back when the agents are done." },
    completed,
    { type: "task-ended", taskId: "t2", reason: "stopped" },
    { type: "user", prompt: "The agents you gave tasks to have finished after your last reply.", origin: "task-results" },
    { type: "text", text: "The review could not run because its agent is signed out, and you stopped the docs check." },
    completed,
  ]),
  "claude-review", {}, [
    { type: "user", prompt: reviewTask, origin: "main-agent" },
    { type: "turn-end", reason: "failed", exitCode: 1, errorText: "The agent was signed out." },
  ],
);

function queued(state: AppState, held?: true): AppState {
  const prompts = ["Also check that Back works after clearing all filters.", "Then ask #claude-implementer to run the full test suite and write release notes for every change since the last tag."];
  const queue = prompts.map((prompt, index) => ({ requestId: `queued-${index}`, prompt, ...(held && { held }) }));
  return { ...state, chats: state.chats.map((chat) => (chat.id === project.id ? { ...chat, queue } : chat)) };
}

function longContent(): AppState {
  let state: AppState = selected;
  for (let i = 1; i <= 30; i++) {
    state = addChat(state, { ...project, id: `task-${i}`, title: `Review map layer ${i}` }, []);
  }
  const chat = {
    ...project,
    id: "long",
    title: "Investigate slow search results after importing a large collection of offline maps and rebuilding the location index",
    workingFolder: "/work/atlas/packages/search/examples/offline/location-index/benchmarks/large-collections",
  };
  const events: ChatEventBody[] = [];
  for (let i = 1; i <= 20; i++) {
    events.push(
      { type: "user", prompt: `How did batch ${i} perform?` },
      { type: "text", text: `Batch ${i} indexed 2,000 places in ${100 + i * 6} ms.\nReport: reports/${"offline-map-".repeat(12)}${i}.json` },
      completed,
    );
  }
  return addChat({ ...state, selectedChatId: chat.id }, chat, events);
}

const unavailable: AppState = {
  ...selected,
  profiles: profiles.filter((profile) => profile.id !== project.profileId),
  chatNotices: { [project.id]: "The profile for this chat is no longer available." },
};
const checkingModels: AppState = {
  ...empty,
  profiles: profiles.map(({ models: _models, ...profile }) => ({ ...profile, checkingModels: true })),
};
const failedCheck: AppState = {
  ...empty,
  profiles: profiles.map(({ models: _models, ...profile }) => ({
    ...profile, modelsProblem: "it ended with exit code 1: Not signed in. Run the login command first.",
  })),
};
const signedOut: AppState = {
  ...empty,
  profiles: profiles.map((profile, index) => (index === 0 ? { ...profile, signedOut: true } : profile)),
};
const allSignedOut: AppState = { ...empty, profiles: profiles.map((profile) => ({ ...profile, signedOut: true })) };
const invalidFolder = { ...empty, notice: "Working folder does not exist." };
const disconnected = reduce(running, { type: "connection", status: "closed" });
const incompatible = reduce(selected, { type: "incompatible" });
function withSkills(state: AppState): AppState {
  if (state.selectedChatId === undefined) return state;
  const list = [
    { name: "code-review", description: "Review the current diff for correctness bugs.", invocation: "/code-review " },
    { name: "release-notes", description: "Draft release notes from the merged pull requests since the last tag.", invocation: "/release-notes " },
    { name: "refactor", description: "Restructure code without changing what it does.", invocation: "/refactor " },
    { name: "pdf", description: "Read, fill or create PDF files.", invocation: "/pdf " },
  ];
  return { ...state, skills: { ...state.skills, [state.selectedChatId]: { list } } };
}

function withFiles(state: AppState): AppState {
  if (state.selectedChatId === undefined) return state;
  const folders = {
    "": {
      entries: [
        { name: ".github", kind: "folder" },
        { name: "docs", kind: "folder" },
        { name: "src", kind: "folder" },
        { name: ".env", kind: "file" },
        { name: "package.json", kind: "file" },
        { name: "README.md", kind: "file" },
      ],
    },
    "src/": {
      entries: [
        { name: "components", kind: "folder" },
        { name: "app.tsx", kind: "file" },
        { name: "main.tsx", kind: "file" },
        { name: "styles.css", kind: "file" },
      ],
    },
  } satisfies AppState["files"][string];
  return { ...state, files: { ...state.files, [state.selectedChatId]: folders } };
}

const mentioning = queued(projectChat([
  { type: "user", prompt: "/code-review @src/search.ts and @\"docs/release notes.md\" with #claude-review, then ask #docs-writer to update the guide." },
  { type: "text", text: "I’ll start with the review." },
], "running"));

const defaultScenario: Scenario = { id: "conversation", label: "Conversation and tools", state: selected };

export const scenarios: Scenario[] = [
  defaultScenario,
  { id: "markdown", label: "Markdown and code", state: markdown },
  {
    id: "limits",
    label: "Agent limits",
    state: {
      ...selected,
      profiles: [
        ...profiles,
        { id: "test", label: "Testing", agent: "example", limits: { hourly: { hours: 1, usedPercent: 100 }, weekly: { usedPercent: 0 } } },
        { id: "docs", label: "Documentation", agent: "example" },
      ],
    },
  },
  {
    id: "update",
    label: "Update available",
    state: { ...selected, availableUpdate: { version: "1.3.0", currentVersion: "1.2.4", command: "urakle update" } },
  },
  { id: "draft", label: "Multiline draft", state: selected, initialDraft: "Can you check this on mobile too?\nInclude the empty state." },
  { id: "skills", label: "Skills menu", state: withSkills(selected), initialDraft: "/re" },
  { id: "files", label: "Files menu", state: withFiles(selected), initialDraft: 'Compare @"docs/release notes.md" with @src/' },
  { id: "agents-menu", label: "Agents menu", state: manyAgents, initialDraft: "Ask #" },
  { id: "mentions", label: "Mentions in messages", state: withFiles(withSkills(mentioning)), initialDraft: 'Compare @"docs/release notes.md" with ' },
  { id: "queued", label: "Queued messages", state: queued(delegated), initialDraft: "Then update the changelog." },
  { id: "held", label: "Queued messages on hold", state: queued(stopped, true) },
  { id: "parallel-tasks", label: "Tasks in parallel", state: parallel },
  { id: "failed-task", label: "Failed and stopped tasks", state: failedTask },
  { id: "sub-chat", label: "Sub-chat", state: { ...parallel, openSubChatId: "claude-review" } },
  { id: "settings", label: "Settings", state: selected, initialSettingsOpen: true },
  { id: "no-named-agents", label: "Settings without agents", state: { ...selected, agents: [], customProfiles: [] }, initialSettingsOpen: true },
  { id: "running", label: "Tool in progress", state: running },
  { id: "streaming", label: "Streaming reply", state: { ...selected, selectedChatId: review.id } },
  { id: "retrying", label: "Agent retry", state: retrying },
  { id: "stopped", label: "Stopped turn", state: stopped },
  { id: "failed", label: "Tool and turn errors", state: failed },
  { id: "notice", label: "Unavailable profile", state: unavailable },
  { id: "long", label: "Long content", state: longContent() },
  { id: "loading", label: "Loading history", state: { ...selected, histories: reviewing.histories } },
  { id: "blank", label: "Empty chat", state: { ...selected, selectedChatId: "blank" } },
  { id: "unselected", label: "No selection", state: { ...selected, selectedChatId: undefined } },
  { id: "empty", label: "No chats", state: empty },
  { id: "new", label: "New chat", state: empty, initialFormOpen: true },
  { id: "checking-models", label: "New chat, models not checked yet", state: checkingModels, initialFormOpen: true },
  { id: "failed-check", label: "New chat, failed model check", state: failedCheck, initialFormOpen: true },
  { id: "signed-out", label: "New chat, one agent signed out", state: signedOut, initialFormOpen: true },
  { id: "all-signed-out", label: "New chat, no agent signed in", state: allSignedOut, initialFormOpen: true },
  { id: "no-folder", label: "No default folder", state: { ...empty, defaultWorkingFolder: undefined }, initialFormOpen: true },
  { id: "no-agents", label: "No agents", state: { ...empty, profiles: [] }, initialFormOpen: true },
  { id: "creating", label: "Creating chat", state: { ...empty, firstMessage: { requestId: "pending", prompt: "Keep search filters when the page is refreshed", status: "sending" } }, initialFormOpen: true },
  { id: "invalid-folder", label: "Working folder error", state: invalidFolder, initialFormOpen: true },
  { id: "connecting", label: "Connecting", state: initialState() },
  { id: "disconnected", label: "Reconnecting", state: disconnected },
  { id: "incompatible", label: "Reload needed", state: incompatible, initialDraft: "Can you check this on mobile too?" },
];

export function scenarioFor(id: string) {
  return scenarios.find((scenario) => scenario.id === id) ?? defaultScenario;
}
