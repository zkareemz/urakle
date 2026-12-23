import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { browserSettings, loadTheme, showTheme } from "./color-theme.ts";
import { AppFailure, ErrorBoundary } from "./error-boundary.tsx";

showTheme(loadTheme(browserSettings()));

const Root = import.meta.env.DEV && import.meta.env.MODE === "preview"
  ? (await import("./preview/preview.tsx")).Preview
  : App;

const root = document.getElementById("root");
if (root === null) throw new Error("The page has no #root element.");
createRoot(root).render(
  <StrictMode>
    <ErrorBoundary fallback={<AppFailure />}>
      <Root />
    </ErrorBoundary>
  </StrictMode>,
);
