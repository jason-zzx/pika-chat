import { useEffect, useState } from "react";
import type { DiagramPlugin, PluginConfig } from "streamdown";
import type { CodeHighlighterPlugin } from "@streamdown/code";

import ArtifactCodeBlock from "./ArtifactCodeBlock";

// Same bound as the highlighter's own result cache.
const MAX_REMEMBERED_BLOCKS = 5000;

/**
 * Keeps Shiki off the mount path. A block whose code has not been highlighted
 * yet is highlighted on an idle callback, one block per callback (the
 * tokenization itself runs in a microtask right after the callback), and
 * renders as plain text until its tokens arrive. Blocks that were highlighted
 * before come straight from the highlighter's cache, and streaming blocks
 * (`isIncomplete`) pass straight through so a block being written is colored
 * as it grows instead of flickering between plain and colored.
 *
 * Idle work runs newest-request-first: blocks mount top to bottom, and the
 * visible end of a freshly opened or extended list is its bottom.
 */
export function deferHighlighting(
  base: CodeHighlighterPlugin,
): CodeHighlighterPlugin {
  const highlighted = new Set<string>();
  const idleQueue: (() => void)[] = [];
  const remember = (key: string) => {
    highlighted.add(key);
    if (highlighted.size > MAX_REMEMBERED_BLOCKS) {
      highlighted.delete(highlighted.values().next().value!);
    }
  };
  const scheduleDrain = () => {
    const drain = () => {
      idleQueue.pop()?.();
      if (idleQueue.length > 0) {
        scheduleDrain();
      }
    };
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(drain, { timeout: 1000 });
    } else {
      setTimeout(drain, 1);
    }
  };
  return {
    ...base,
    highlight(options, callback) {
      const key = `${options.language}\n${options.code}`;
      if (options.isIncomplete || highlighted.has(key)) {
        return base.highlight(options, callback);
      }
      idleQueue.push(() => {
        const cached = base.highlight(options, (result) => {
          remember(key);
          callback?.(result);
        });
        if (cached) {
          remember(key);
          callback?.(cached);
        }
      });
      if (idleQueue.length === 1) {
        scheduleDrain();
      }
      return null;
    },
  };
}

// Module-level promise caches: every Markdown instance shares one network
// request and one plugin object per plugin kind, so the `plugins` prop
// identity Streamdown's memo compares against stays stable. The resolved
// objects are mirrored in `loaded` so a Markdown mounting after the first
// load renders with its plugins on the very first pass (no plain render
// followed by a full reparse). They stay empty during SSR and hydration.
let basePluginsPromise: Promise<PluginConfig> | null = null;
let mermaidPluginPromise: Promise<DiagramPlugin> | null = null;
let withMermaidPromise: Promise<PluginConfig> | null = null;
const loaded: { base?: PluginConfig; withMermaid?: PluginConfig } = {};

export function loadBasePlugins(): Promise<PluginConfig> {
  basePluginsPromise ??= Promise.all([
    import("@streamdown/code"),
    import("@streamdown/math"),
    import("@streamdown/cjk"),
    // KaTeX styles ride along in the async chunk instead of the entry CSS.
    import("katex/dist/katex.min.css"),
  ]).then(([code, math, cjk]) => {
    loaded.base = {
      code: deferHighlighting(code.code),
      math: math.createMathPlugin({ singleDollarTextMath: true }),
      cjk: cjk.cjk,
      // Languages are matched exactly, hence both spellings.
      renderers: [
        {
          component: ArtifactCodeBlock,
          language: ["html", "svg", "xml", "HTML", "SVG", "XML", "skill", "SKILL"],
        },
      ],
    };
    return loaded.base;
  });
  return basePluginsPromise;
}

// Fenced blocks may be indented up to 3 spaces; `\b` keeps ```` ```mermaidfoo ````
// from matching while allowing a trailing info string.
export function textNeedsMermaid(text: string): boolean {
  return /^ {0,3}```mermaid\b/m.test(text);
}

export function loadMermaidPlugin(): Promise<DiagramPlugin> {
  mermaidPluginPromise ??= import("@streamdown/mermaid").then((m) => m.mermaid);
  return mermaidPluginPromise;
}

function loadPlugins(withMermaid: boolean): Promise<PluginConfig> {
  if (!withMermaid) {
    return loadBasePlugins();
  }
  withMermaidPromise ??= Promise.all([
    loadBasePlugins(),
    loadMermaidPlugin(),
  ]).then(([base, mermaid]) => {
    loaded.withMermaid = { ...base, mermaid };
    return loaded.withMermaid;
  });
  return withMermaidPromise;
}

/**
 * Loads Streamdown plugins. Returns `undefined` until the base plugins are
 * ready on the very first mount of the session, so Streamdown falls back to
 * its plain rendering (content stays readable); every later mount starts with
 * the loaded plugins. The reference only changes when the plugin set actually
 * grows (base ready, or a mermaid fence appears in the text).
 */
export function useStreamdownPlugins(text: string): PluginConfig | undefined {
  const needsMermaid = textNeedsMermaid(text);
  const [plugins, setPlugins] = useState(() =>
    needsMermaid ? loaded.withMermaid : loaded.base,
  );

  useEffect(() => {
    let cancelled = false;
    void loadPlugins(needsMermaid).then((next) => {
      if (!cancelled) {
        setPlugins(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [needsMermaid]);

  return plugins;
}
