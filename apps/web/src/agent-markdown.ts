import { createElement } from "react";
import { code } from "@streamdown/code";
import { Streamdown, type StreamdownProps } from "streamdown/core";

const options: StreamdownProps = {
  className: "agent-markdown space-y-3",
  plugins: { code },
  controls: { code: { copy: true, download: false }, table: false },
  lineNumbers: false,
  skipHtml: true,
  components: {
    img: ({ alt }) => alt || null,
    a: ({ href, children }) => href && /^https?:\/\//i.test(href)
      ? createElement("a", { href, target: "_blank", rel: "noopener noreferrer" }, children)
      : children,
  },
};

export function AgentMarkdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return createElement(Streamdown, {
    ...options,
    mode: streaming ? "streaming" : "static",
    isAnimating: streaming,
    caret: streaming ? "block" : undefined,
    children: text,
  });
}
