import { defaultRemarkPlugins } from "streamdown";

import type { MdastNode } from "./citations";

/** Ends the `meta` of a code block whose closing fence is missing. Prefixed,
 * because everything before it is what the model wrote after the language. */
export const UNCLOSED_FENCE = "pika-unclosed";

/**
 * remark plugin marking code blocks without a closing fence, which are still
 * being written or were cut off. Streamdown's own `isIncomplete` cannot tell:
 * it needs `isAnimating`, which also disables the controls of every finished
 * block, and it turns false for a reply that was stopped halfway.
 */
export function remarkUnclosedFence() {
  return (tree: MdastNode, file: { toString(): string }) => {
    const source = file.toString();
    (function walk(node: MdastNode) {
      if (node.type === "code" && node.position) {
        const text = source.slice(
          node.position.start.offset,
          node.position.end.offset,
        );
        // No fence: an indented code block, which has nothing to close.
        const fence = /^(?:`{3,}|~{3,})/.exec(text)?.[0];
        if (fence && !new RegExp(`\\n[ \\t>]*${fence}+[ \\t]*$`).test(text)) {
          node.meta = `${node.meta ?? ""} ${UNCLOSED_FENCE}`.trim();
        }
      }
      node.children?.forEach(walk);
    })(tree);
  };
}

/**
 * Streamdown's `remarkPlugins` prop replaces its defaults, so they are listed
 * here. The fence plugin has to come first: codeMeta, one of the defaults,
 * hands `meta` on to the code renderers. Module-level for identity stability.
 */
export const REMARK_PLUGINS = [
  remarkUnclosedFence,
  ...Object.values(defaultRemarkPlugins),
];
