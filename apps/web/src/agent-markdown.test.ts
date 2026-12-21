import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentMarkdown } from "./agent-markdown.ts";

function render(text: string, streaming = false) {
  return renderToStaticMarkup(createElement(AgentMarkdown, { text, streaming }));
}

test("agent text supports headings, lists, tables and code with a copy control", () => {
  const html = render("## Results\n\n- One\n- Two\n\n| Test | Result |\n| --- | --- |\n| Search | Pass |\n\n```ts\nconst n = 1;\n```");
  for (const tag of ["h2", "ul", "table", "pre", "code"]) assert.ok(html.includes("<" + tag), tag);
  assert.match(html, /aria-label="Copy Code"/);
});

test("only streaming replies complete unfinished formatting", () => {
  assert.match(render("An **unfinished", true), /data-streamdown="strong">unfinished/);
  assert.match(render("An **unfinished"), /\*\*unfinished/);
  assert.match(render("```ts\nconst value =", true), /<pre/);
});

test("raw HTML and images stay inert while web links open separately", () => {
  for (const live of [true, false]) {
    const html = render('<img src="https://example.org/a">\n\n![Diagram](https://example.org/b)\n\n[Docs](https://example.org/) [Other](javascript:alert)', live);
    assert.doesNotMatch(html, /<img|href="javascript:|src="https:/i);
    assert.match(html, /Diagram/);
    assert.match(html, /href="https:\/\/example.org\/"/);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="noopener noreferrer"/);
  }
});
