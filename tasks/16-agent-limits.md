# 16 — Agent limits panel

**Depends on:** 02, 07, 09, 15

## Do
- Show each available profile with an icon, name and short-term and weekly usage in a collapsible right panel.
- Use reported windows and percentages, distinguish missing data from zero and stop showing expired readings.
- Pass limits from adapter output to connected browsers by profile. Keep them out of chat history.
- Include sample readings in the web preview and make the panel accessible on narrow screens.

## Done when
- Verify parsing, updates, reconnects and missing data with tests. Check the panel in desktop and mobile previews.
- Build, typecheck and tests pass. Document how the panel gets its values.
