const installCommands = {
  curl: {
    prompt: "$",
    command: "curl -fsSL https://raw.githubusercontent.com/zkareemz/urakle/main/install.sh | bash",
  },
  brew: {
    prompt: "$",
    command: "brew install zkareemz/tap/urakle",
  },
  npx: {
    prompt: "$",
    command: "npx urakle",
  },
  windows: {
    prompt: "PS>",
    command: "irm https://raw.githubusercontent.com/zkareemz/urakle/main/install.ps1 | iex",
  },
};

const demoChats = [
  {
    id: "atlas",
    title: "Keep search filters on refresh",
    workingFolder: "/work/atlas",
    profileLabel: "Claude Code",
    agent: "claude",
    logo: "./assets/claude.svg",
    turns: [
      {
        prompt: "Why do the filters disappear when I refresh the search page?",
        tools: [
          {
            name: "Read",
            summary: "src/search.ts",
            input: '{\n  "file": "src/search.ts",\n  "lines": [12, 24]\n}',
            output: "const filters = new Set<string>();\nconst currentPage = 1;",
          },
        ],
        reply:
          "The page keeps active filters in an in-memory Set, so reloading starts fresh. Syncing them to the URL query string fixes refresh and makes filtered views shareable.",
      },
      {
        prompt: "Do that and run the search tests. Make sure Back restores previous filters.",
        tools: [
          {
            name: "Run",
            summary: "pnpm test search",
            input: "pnpm test search",
            output: "PASS src/search.test.ts\n  ✓ restores filters on reload (14 ms)\n  ✓ restores filters on popstate Back/Forward (9 ms)",
            open: true,
          },
        ],
        reply:
          "Done! Filters now round-trip through the query string, popstate restores previous selections on Back/Forward, and both tests pass.",
      },
    ],
  },
  {
    id: "gateway",
    title: "Audit rate-limiter race condition",
    workingFolder: "/work/api-gateway",
    profileLabel: "Codex",
    agent: "codex",
    logo: "./assets/codex.png",
    turns: [
      {
        prompt: "Check if concurrent bursts can bypass the sliding-window counter in limiter.ts.",
        tools: [
          {
            name: "Read",
            summary: "src/limiter.ts",
            input: '{\n  "file": "src/limiter.ts",\n  "lines": [41, 68]\n}',
            output: "const count = await store.get(key);\nif (count < max) await store.incr(key);",
          },
          {
            name: "Run",
            summary: "pnpm test limiter",
            input: "pnpm test limiter",
            output: "PASS src/limiter.test.ts\n  ✓ enforces cap across 50 parallel requests",
          },
        ],
        reply:
          "Found it: reading the count before incrementing lets parallel requests slip past the cap. Replaced the split get/incr pair with a single atomic Lua increment-and-expire check.",
      },
    ],
  },
  {
    id: "sync",
    title: "Trace offline queue retry loop",
    workingFolder: "/work/mobile-sync",
    profileLabel: "Antigravity",
    agent: "agy",
    logo: "./assets/agy.svg",
    turns: [
      {
        prompt: "Why does the sync worker keep retrying mutations that already returned 409 Conflict?",
        tools: [
          {
            name: "Read",
            summary: "packages/sync/queue.ts",
            input: '{\n  "file": "packages/sync/queue.ts",\n  "lines": [88, 109]\n}',
            output: "if (!res.ok) {\n  scheduleRetry(item, attempt + 1);\n}",
          },
        ],
        reply:
          "Every non-2xx status falls into scheduleRetry. Treating 409 as a conflict resolution event instead of a transient network failure stops the infinite retry loop.",
      },
    ],
  },
];

const simulatedReplies = [
  {
    toolName: "Run",
    toolSummary: "pnpm typecheck && pnpm test",
    toolInput: "pnpm typecheck && pnpm test",
    toolOutput: "✓ @urakle/protocol typecheck\n✓ @urakle/adapters 42 tests passed\n✓ all checks green in 1.4s",
    text: "All typechecks and unit tests are green. No regressions across the workspace—ready whenever you want to ship it.",
  },
  {
    toolName: "Read",
    toolSummary: "src/theme-tokens.css",
    toolInput: '{\n  "file": "src/theme-tokens.css"\n}',
    toolOutput: "--color-accent: light-dark(#ef5625, #ff774d);\n--color-ink: light-dark(#202120, #f3f3f1);",
    text: "Contrast ratio checks out at 8.4:1 in dark mode and 11.2:1 in light mode, and focus outlines stay crisp on keyboard navigation.",
  },
];

let activeChatId = "atlas";
let searchFilter = "";
let streamTimer = null;
let replyCounter = 0;

function initTheme() {
  const saved = localStorage.getItem("urakle-docs-theme");
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  const initial = saved ?? (prefersLight ? "light" : "dark");
  document.documentElement.setAttribute("data-theme", initial);

  const toggle = document.getElementById("theme-toggle");
  if (!toggle) return;
  toggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    const next = current === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("urakle-docs-theme", next);
  });
}

function initInstallSwitchers() {
  const groups = document.querySelectorAll("[data-install-group]");
  groups.forEach((group) => {
    const tabs = group.querySelectorAll("[data-install-key]");
    const promptNode = group.querySelector("[data-install-prompt]");
    const codeNode = group.querySelector("[data-install-code]");
    const copyBtn = group.querySelector("[data-copy-btn]");
    let currentKey = "curl";

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const key = tab.getAttribute("data-install-key");
        if (!key || !installCommands[key]) return;
        currentKey = key;
        tabs.forEach((item) => item.setAttribute("aria-selected", String(item === tab)));
        if (promptNode) promptNode.textContent = installCommands[key].prompt;
        if (codeNode) codeNode.textContent = installCommands[key].command;
      });
    });

    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const text = installCommands[currentKey].command;
        try {
          await navigator.clipboard.writeText(text);
          const label = copyBtn.querySelector("span");
          if (label) label.textContent = "Copied!";
          copyBtn.classList.add("copied");
          window.setTimeout(() => {
            if (label) label.textContent = "Copy";
            copyBtn.classList.remove("copied");
          }, 1800);
        } catch {
          if (codeNode) {
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(codeNode);
            selection?.removeAllRanges();
            selection?.addRange(range);
          }
        }
      });
    }
  });
}

function stopActiveStream(markStopped = false) {
  if (streamTimer !== null) {
    window.clearInterval(streamTimer);
    streamTimer = null;
  }
  const activeStreamNode = document.querySelector(".mock-reply-text.streaming");
  if (activeStreamNode) {
    activeStreamNode.classList.remove("streaming");
    if (markStopped) {
      const note = document.createElement("p");
      note.className = "mock-reply-text";
      note.style.color = "var(--muted)";
      note.style.fontSize = "0.78rem";
      note.textContent = "⏹ Turn stopped — process tree terminated cleanly.";
      activeStreamNode.parentElement?.appendChild(note);
    }
  }
  setRunningState(false);
}

function setRunningState(running) {
  const statusBadge = document.getElementById("demo-status-badge");
  const statusText = document.getElementById("demo-status-text");
  const sendBtn = document.getElementById("demo-send-btn");
  const stopBtn = document.getElementById("demo-stop-btn");
  const input = document.getElementById("demo-input");

  if (statusBadge && statusText) {
    statusBadge.classList.toggle("running", running);
    statusText.textContent = running ? "Running" : "Idle";
  }
  if (sendBtn && stopBtn) {
    sendBtn.hidden = running;
    stopBtn.hidden = !running;
  }
  if (input) {
    input.placeholder = running ? "Agent is responding…" : "Try sending a message in this preview…";
  }
  renderSidebar();
}

function getActiveChat() {
  return demoChats.find((chat) => chat.id === activeChatId) ?? demoChats[0];
}

function createToolElement(tool) {
  const details = document.createElement("details");
  details.className = "mock-tool";
  if (tool.open) details.open = true;

  const summary = document.createElement("summary");

  const termIcon = document.createElement("span");
  termIcon.className = "mono";
  termIcon.textContent = ">_";

  const name = document.createElement("span");
  name.className = "mock-tool-name";
  name.textContent = tool.name;

  const arg = document.createElement("span");
  arg.className = "mock-tool-arg mono";
  arg.textContent = tool.summary;

  const ok = document.createElement("span");
  ok.className = "mock-tool-ok";
  ok.textContent = "✓";

  const chevron = document.createElement("span");
  chevron.className = "mock-tool-chevron";
  chevron.textContent = "▾";

  summary.append(termIcon, name, arg, ok, chevron);
  details.appendChild(summary);

  const inputWrap = document.createElement("div");
  inputWrap.className = "mock-tool-body";
  const inputLabel = document.createElement("div");
  inputLabel.className = "mock-tool-body-label";
  inputLabel.textContent = "Input";
  const inputPre = document.createElement("pre");
  inputPre.textContent = tool.input;
  inputWrap.append(inputLabel, inputPre);

  const outputWrap = document.createElement("div");
  outputWrap.className = "mock-tool-body";
  const outputLabel = document.createElement("div");
  outputLabel.className = "mock-tool-body-label";
  outputLabel.textContent = "Output";
  const outputPre = document.createElement("pre");
  outputPre.textContent = tool.output;
  outputWrap.append(outputLabel, outputPre);

  details.append(inputWrap, outputWrap);
  return details;
}

function createAgentHeader(chat) {
  const header = document.createElement("div");
  header.className = "mock-agent-header";
  const img = document.createElement("img");
  img.src = chat.logo;
  img.alt = "";
  const span = document.createElement("span");
  span.textContent = chat.profileLabel;
  header.append(img, span);
  return header;
}

function renderSidebar() {
  const list = document.getElementById("demo-chat-list");
  if (!list) return;
  list.replaceChildren();

  const query = searchFilter.trim().toLowerCase();
  const matching = demoChats.filter((chat) =>
    [chat.title, chat.profileLabel, chat.workingFolder].some((field) => field.toLowerCase().includes(query)),
  );

  if (matching.length === 0) {
    const empty = document.createElement("p");
    empty.style.padding = "0.5rem 0.7rem";
    empty.style.fontSize = "0.78rem";
    empty.style.color = "var(--muted)";
    empty.textContent = "No matching chats";
    list.appendChild(empty);
    return;
  }

  matching.forEach((chat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mock-chat-item${chat.id === activeChatId ? " active" : ""}`;

    const meta = document.createElement("span");
    meta.className = "mock-chat-meta";

    const title = document.createElement("span");
    title.className = "mock-chat-title";
    title.textContent = chat.title;

    const sub = document.createElement("span");
    sub.className = "mock-chat-sub";
    sub.textContent = `${chat.profileLabel} · ${chat.workingFolder}`;

    meta.append(title, sub);
    btn.appendChild(meta);

    if (chat.id === activeChatId && streamTimer !== null) {
      const dot = document.createElement("span");
      dot.className = "mock-running-dot";
      btn.appendChild(dot);
    }

    btn.addEventListener("click", () => {
      stopActiveStream(false);
      activeChatId = chat.id;
      renderActiveChat();
      setMobilePane("chat");
    });

    list.appendChild(btn);
  });
}

function renderActiveChat() {
  const chat = getActiveChat();
  const titleNode = document.getElementById("demo-chat-title");
  const folderNode = document.getElementById("demo-chat-folder");
  const profileNode = document.getElementById("demo-composer-profile");
  const logoNode = document.getElementById("demo-composer-logo");
  const messagesNode = document.getElementById("demo-messages");

  if (titleNode) titleNode.textContent = chat.title;
  if (folderNode) folderNode.textContent = chat.workingFolder;
  if (profileNode) profileNode.textContent = chat.profileLabel;
  if (logoNode) logoNode.setAttribute("src", chat.logo);

  renderSidebar();

  if (!messagesNode) return;
  messagesNode.replaceChildren();

  chat.turns.forEach((turn) => {
    const bubble = document.createElement("div");
    bubble.className = "mock-user-bubble";
    bubble.textContent = turn.prompt;

    const group = document.createElement("div");
    group.className = "mock-reply-group";
    group.appendChild(createAgentHeader(chat));

    turn.tools.forEach((tool) => {
      group.appendChild(createToolElement(tool));
    });

    const reply = document.createElement("p");
    reply.className = "mock-reply-text";
    reply.textContent = turn.reply;
    group.appendChild(reply);

    messagesNode.append(bubble, group);
  });

  messagesNode.scrollTop = messagesNode.scrollHeight;
}

function simulateLiveTurn(promptText) {
  const trimmed = promptText.trim();
  if (!trimmed) return;

  stopActiveStream(false);
  setMobilePane("chat");

  const chat = getActiveChat();
  const messagesNode = document.getElementById("demo-messages");
  if (!messagesNode) return;

  const sample = simulatedReplies[replyCounter % simulatedReplies.length];
  replyCounter += 1;

  const bubble = document.createElement("div");
  bubble.className = "mock-user-bubble";
  bubble.textContent = trimmed;

  const group = document.createElement("div");
  group.className = "mock-reply-group";
  group.appendChild(createAgentHeader(chat));

  messagesNode.append(bubble, group);
  messagesNode.scrollTop = messagesNode.scrollHeight;
  setRunningState(true);

  const tokens = sample.text.split(" ");
  let step = 0;
  let streamParagraph = null;

  streamTimer = window.setInterval(() => {
    if (step === 0) {
      const toolNode = createToolElement({
        name: sample.toolName,
        summary: sample.toolSummary,
        input: sample.toolInput,
        output: sample.toolOutput,
        open: false,
      });
      group.appendChild(toolNode);
      streamParagraph = document.createElement("p");
      streamParagraph.className = "mock-reply-text streaming";
      group.appendChild(streamParagraph);
      step += 1;
      messagesNode.scrollTop = messagesNode.scrollHeight;
      return;
    }

    const tokenIndex = step - 1;
    if (tokenIndex < tokens.length && streamParagraph) {
      streamParagraph.textContent += (tokenIndex === 0 ? "" : " ") + tokens[tokenIndex];
      messagesNode.scrollTop = messagesNode.scrollHeight;
      step += 1;
      return;
    }

    if (streamParagraph) streamParagraph.classList.remove("streaming");
    chat.turns.push({
      prompt: trimmed,
      tools: [
        {
          name: sample.toolName,
          summary: sample.toolSummary,
          input: sample.toolInput,
          output: sample.toolOutput,
        },
      ],
      reply: sample.text,
    });
    stopActiveStream(false);
  }, 65);
}

function setMobilePane(pane) {
  const app = document.getElementById("demo-app");
  if (!app) return;
  app.setAttribute("data-pane", pane);
  const buttons = document.querySelectorAll("[data-pane-btn]");
  buttons.forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.getAttribute("data-pane-btn") === pane));
  });
}

function initDemo() {
  renderActiveChat();

  const searchInput = document.getElementById("demo-search-input");
  if (searchInput) {
    searchInput.addEventListener("input", (event) => {
      searchFilter = event.target.value;
      renderSidebar();
    });
  }

  const form = document.getElementById("demo-composer-form");
  const input = document.getElementById("demo-input");
  if (form && input) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (streamTimer !== null) return;
      const value = input.value;
      if (!value.trim()) return;
      input.value = "";
      simulateLiveTurn(value);
    });
  }

  const stopBtn = document.getElementById("demo-stop-btn");
  if (stopBtn) {
    stopBtn.addEventListener("click", () => {
      stopActiveStream(true);
    });
  }

  const newChatBtn = document.getElementById("demo-new-btn");
  if (newChatBtn) {
    newChatBtn.addEventListener("click", () => {
      const currentIndex = demoChats.findIndex((item) => item.id === activeChatId);
      const next = demoChats[(currentIndex + 1) % demoChats.length];
      stopActiveStream(false);
      activeChatId = next.id;
      renderActiveChat();
      setMobilePane("chat");
      input?.focus();
    });
  }

  document.querySelectorAll("[data-demo-prompt]").forEach((pill) => {
    pill.addEventListener("click", () => {
      const prompt = pill.getAttribute("data-demo-prompt");
      if (prompt) simulateLiveTurn(prompt);
    });
  });

  document.querySelectorAll("[data-pane-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pane = btn.getAttribute("data-pane-btn");
      if (pane) setMobilePane(pane);
    });
  });
}

initTheme();
initInstallSwitchers();
initDemo();
