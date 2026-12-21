# 14 — Static web preview

**Depends on:** 10

## Do
- Launch the web UI with hot reload and synthetic data, without the urakle server, app data or agent CLIs.
- Reuse the app's components. Make preview states selectable by name and URL, with no automatic transitions.
- Cover connection, new chat, history, running turns, tools, errors, notices and long content.
- Keep preview data and controls out of the production build. Leave the visual redesign for a separate task.

## Done when
- The preview opens directly into a populated chat. Scenarios can be switched, refreshed and inspected in a browser.
- Tests, typecheck and build pass. The README explains how to launch and extend the preview.
