# 29 — Files in the message box

**Depends on:** 02, 09, 10, 28

## Do
- Typing `@` at the start of a message or after a space lists files and folders, relative to the chat's working folder. `../` goes to the parent folder. Matching works folder by folder, like shell path completion: `@src/` lists `src`, and the text after the last `/` filters it.
- The server lists one folder per request for the asking page, refuses protected folders and caps long lists. It does not cache.
- Picking a folder inserts its path and keeps the list open on it; a path with whitespace continues as `@"my folder/`, which the list also reads. Picking a file adds a chip and closes the list. Arrow keys, Enter/Tab and Escape work as in the skill menu.
- A file chip is one element in the message box: it shows the file name with the path on hover, the cursor cannot go inside it, and one Backspace or Delete removes it. It is sent as `@path`, quoted (`@"my file.md"`) only when the path has whitespace, the same for every agent. Quoted mentions in a prompt shown again (e.g. a message that was not sent) become chips again. Copy and cut give the sent text.

## Done when
- Test token parsing, matching, insertion, the chip draft model (sent text, quoting, ranges, copying), folder listing (sorting, `../`, symlinks, missing and protected folders, truncation), message parsing and state. Check the menu in a browser.
- Update documentation and pass build, typecheck and tests.
