const installMethods = {
  shell: {
    command: "curl -fsSL https://raw.githubusercontent.com/zkareemz/urakle/main/install.sh | bash",
    hint: ["Then type ", "urakle", " and your browser opens."],
  },
  brew: { command: "brew install zkareemz/tap/urakle", hint: ["Then type ", "urakle", " and your browser opens."] },
  npx: { command: "npx urakle", hint: ["Starts right away. Needs Node.js 22.18 or newer."] },
  windows: {
    command: "irm https://raw.githubusercontent.com/zkareemz/urakle/main/install.ps1 | iex",
    hint: ["Run it in PowerShell, then type ", "urakle", "."],
  },
};

const efforts = ["low", "medium", "high", "xhigh", "max"];

const claudeModels = [
  { label: "Opus", levels: 5 },
  { label: "Sonnet", levels: 3 },
];

const accounts = [
  { label: "Claude Code", logo: "claude.svg", badge: "CC", used: 84, models: claudeModels },
  { label: "Claude (work)", logo: "claude.svg", badge: "CW", used: 12, models: claudeModels },
  { label: "Codex", logo: "codex.png", used: 38, models: [{ label: "GPT-6.3-Astra", levels: 5 }] },
  { label: "agy", logo: "agy.svg", used: 18, models: [{ label: "Gemini Neon", levels: 4 }] },
];

const characters = {
  low: {
    name: "sprinter",
    about: "Quick and light. Good for renames, typos and other small stuff.",
    prompt: (agent) => `Ask ${agent} to fix the typos in the README.`,
  },
  medium: {
    name: "fixer",
    about: "The dependable one. Give it the everyday work.",
    prompt: (agent) => `Let ${agent} take care of the failing tests.`,
  },
  high: {
    name: "reviewer",
    about: "Takes its time. Good for reviews and tricky bugs.",
    prompt: (agent) => `Ask ${agent} to check my changes before I push.`,
  },
  xhigh: {
    name: "detective",
    about: "Looks at everything twice. Give it the bug nobody wants.",
    prompt: (agent) => `Have ${agent} find out why this only fails on Mondays.`,
  },
  max: {
    name: "philosopher",
    about: "Thinks very, very hard. Maybe go get a coffee.",
    prompt: (agent) => `Ask ${agent} if this really needs to be a microservice.`,
  },
};

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function setUpInstaller() {
  const installer = document.querySelector("[data-installer]");
  const command = document.getElementById("hero-command");
  const hint = installer.querySelector("[data-hint]");
  const tabs = [...installer.querySelectorAll("[data-method]")];

  const choose = (method) => {
    const { command: text, hint: [before, code, after] } = installMethods[method];
    command.textContent = text;
    hint.replaceChildren(before, ...(code ? [element("code", { textContent: code }), after] : []));
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.method === method));
  };

  for (const tab of tabs) tab.addEventListener("click", () => choose(tab.dataset.method));
  if (navigator.userAgent.includes("Windows")) choose("windows");
}

function setUpCopyButtons() {
  const status = document.getElementById("copy-status");
  for (const button of document.querySelectorAll("[data-copy]")) {
    const icon = button.querySelector("use");
    let timer;
    button.addEventListener("click", async () => {
      const source = document.getElementById(button.dataset.copy);
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(source.textContent);
        icon.setAttribute("href", "#check");
        status.textContent = "Copied";
      } catch {
        getSelection().selectAllChildren(source);
        status.textContent = "Could not copy. The command is selected instead.";
      }
      timer = setTimeout(() => {
        icon.setAttribute("href", "#copy");
        status.textContent = "";
      }, 1800);
    });
  }
}

function setUpBuilder() {
  const builder = document.getElementById("builder");
  const rows = document.getElementById("model-rows");
  const nameInput = document.getElementById("agent-name");
  const choice = { account: accounts[1], model: claudeModels[0], effort: "high" };
  let ownName = "";

  const showResult = () => {
    const { name, about, prompt } = characters[choice.effort];
    nameInput.placeholder = name;
    if (document.activeElement !== nameInput) nameInput.value = ownName || name;
    document.getElementById("agent-setup").textContent = `${choice.account.label}, ${choice.model.label} ${choice.effort}`;
    document.getElementById("agent-about").textContent = about;
    document.getElementById("agent-prompt").textContent = prompt(`#${ownName || name}`);
    for (const label of builder.querySelectorAll(".effort-names span")) {
      label.classList.toggle("chosen", label.textContent === choice.effort);
    }
    for (const row of rows.children) {
      const chosen = row.model === choice.model;
      row.classList.toggle("chosen", chosen);
      row.style.setProperty("--reached", chosen ? efforts.indexOf(choice.effort) : 0);
    }
  };

  const modelRow = (model) => {
    const levels = efforts.slice(0, model.levels).map((effort) => {
      const input = element("input", {
        type: "radio",
        name: "setup",
        ariaLabel: `${model.label}, ${effort}`,
        checked: model === choice.model && effort === choice.effort,
      });
      input.addEventListener("change", () => {
        Object.assign(choice, { model, effort });
        showResult();
      });
      return element("label", { className: "level", title: effort }, [input, element("span", { textContent: effort })]);
    });
    const line = element("div", { className: "levels" }, levels);
    line.style.setProperty("--last", model.levels - 1);
    return Object.assign(element("div", { className: "model" }, [element("span", { textContent: model.label }), line]), { model });
  };

  const showAccount = () => {
    document.getElementById("account-label").textContent = choice.account.label;
    rows.replaceChildren(...choice.account.models.map(modelRow));
    showResult();
  };

  const accountOption = (account) => {
    const input = element("input", {
      type: "radio",
      name: "account",
      ariaLabel: `${account.label}, ${account.used}% of its short-term limit used`,
      checked: account === choice.account,
    });
    input.addEventListener("change", () => {
      const model = account.models.includes(choice.model) ? choice.model : account.models[0];
      const highest = Math.min(efforts.indexOf(choice.effort), model.levels - 1);
      Object.assign(choice, { account, model, effort: efforts[highest] });
      showAccount();
    });
    const ring = element("span", { className: account.used >= 80 ? "ring high" : "ring" });
    ring.style.setProperty("--used", `${account.used}%`);
    const logo = element("img", { src: `./assets/${account.logo}`, alt: "", width: 22, height: 22 });
    const badge = account.badge ? [element("span", { className: "badge", textContent: account.badge })] : [];
    return element("label", { className: "account", title: account.label }, [input, ring, logo, ...badge]);
  };

  nameInput.addEventListener("input", () => {
    nameInput.value = nameInput.value.replace(/^#/, "").toLowerCase().replace(/\s/g, "-");
    ownName = nameInput.value;
    showResult();
  });
  nameInput.addEventListener("blur", () => setTimeout(showResult));
  builder.addEventListener("submit", (event) => event.preventDefault());
  builder.querySelector(".accounts").append(...accounts.map(accountOption));
  builder.querySelector(".effort-names").append(...efforts.map((effort) => element("span", { textContent: effort })));
  showAccount();
  builder.hidden = false;
}

setUpInstaller();
setUpCopyButtons();
setUpBuilder();
