# 28 — Skills in the message box

**Depends on:** 02, 07, 09, 10, 12, 13, 22

## Do
- Typing `/` at the start of a chat's message box lists the skills the chat's profile can use: skills in the working folder and global ones (user and plugin). Skills only, no built-in or custom commands.
- Discover skills through each CLI's own metadata, in adapters; never start a model turn. The server runs the query for the chat's profile and working folder, caches it per profile and folder, and refreshes it when the chat is opened again.
- Picking a skill inserts the text the adapter gives for calling it. Filter by typing; arrow keys, Enter/Tab and Escape work.

## Done when
- Verify the sources in a throwaway folder; test sanitized fixtures, missing metadata, caching, failures, protected folders and the menu logic. Check the menu in a browser.
- Update documentation and pass build, typecheck and tests.
