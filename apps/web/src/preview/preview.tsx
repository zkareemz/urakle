import { useEffect, useReducer, useState, useSyncExternalStore } from "react";
import { AppView } from "../app-view.tsx";
import { reduce } from "../chat-state.ts";
import { scenarioFor, scenarios, type Scenario } from "./scenarios.ts";
import "./preview.css";

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export function Preview() {
  const [revision, setRevision] = useState(0);
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [id, mode] = hash.slice(1).split("/");
  const scenario = scenarioFor(id ?? "");
  const clean = mode === "clean";

  useEffect(() => {
    if (!clean) return;
    function showToolbar(event: KeyboardEvent) {
      if (event.key === "Escape") location.hash = scenario.id;
    }
    window.addEventListener("keydown", showToolbar);
    return () => window.removeEventListener("keydown", showToolbar);
  }, [clean, scenario]);

  return (
    <div className={clean ? undefined : "preview"}>
      {!clean && (
        <div className="preview-bar">
          <label htmlFor="scenario">Static preview</label>
          <select
            id="scenario"
            value={scenario.id}
            onChange={(event) => {
              location.hash = event.target.value;
            }}
          >
            {scenarios.map(({ id, label }) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
          <button type="button" onClick={() => setRevision((value) => value + 1)}>Reset</button>
          <a href={`#${scenario.id}/clean`} title="Press Escape to show the toolbar">Hide toolbar</a>
        </div>
      )}
      <Snapshot key={`${scenario.id}-${revision}`} scenario={scenario} />
    </div>
  );
}

function Snapshot({ scenario }: { scenario: Scenario }) {
  const [state, dispatch] = useReducer(reduce, scenario.state);
  const originalChat = state.selectedChatId === scenario.state.selectedChatId;
  return (
    <AppView
      state={state}
      dispatch={dispatch}
      send={() => false}
      initialSettingsOpen={originalChat && scenario.initialSettingsOpen}
      initialFormOpen={originalChat && scenario.initialFormOpen}
      initialDraft={originalChat && scenario.initialDraft ? { prompt: scenario.initialDraft } : undefined}
    />
  );
}
