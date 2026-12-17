import { DefaultChatTransport, type UIMessageChunk } from "ai";

import { z } from "zod";

import { browserEventSchema } from "@/lib/schemas/browser-work";
import { chatMetadataSchema, type ChatMetadata, type ChatUIMessage } from "@/lib/schemas/chat";
import type { LocalTurn } from "./selection";

/** Request metadata is not the POST body. Preparing inside sendMessages keeps
 * the SDK's submitted/stop/queue state active during IndexedDB reads. */
export class GuestSend {
  constructor(readonly prepare: () => Promise<{ body: Record<string, unknown>; local?: LocalTurn }>) {}
}

export class ChatTransport extends DefaultChatTransport<ChatUIMessage> {
  override async sendMessages(options: Parameters<DefaultChatTransport<ChatUIMessage>["sendMessages"]>[0]) {
    if (!(options.metadata instanceof GuestSend)) return super.sendMessages(options);
    const { body, local } = await options.metadata.prepare();
    const source = await super.sendMessages({ ...options, body, metadata: undefined });
    return local ? withBrowserWork(source, local) : source;
  }
}

// Only this page can stop its provider and send its SDK's partial response.
// A different tab falls through to the normal authoritative stop endpoint.
const topicSchema = z.object({ topicId: z.string().min(1), streamId: z.string().min(1) });
const running = new Map<string, AbortController>();
export function stopDirectTurn(id: string) {
  const controller = running.get(id);
  controller?.abort();
  return !!controller;
}

/** Merge ephemeral browser work into the existing SDK stream. The reader must
 * keep consuming SSE during inference: a stop on another tab or topic deletion
 * closes the subscription and aborts the provider request here. */
export function withBrowserWork(
  source: ReadableStream<UIMessageChunk>, local: LocalTurn,
  generationId?: string,
) {
  const reader = source.getReader();
  const controller = new AbortController();
  let messageId: string | undefined;
  let answerStarted = false;
  let metadata: ChatMetadata = {};
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    controller.abort();
    if (generationId && running.get(generationId) === controller) running.delete(generationId);
  };
  return new ReadableStream<UIMessageChunk>({
    async start(output) {
      const publish = (chunk: UIMessageChunk) => {
        if (closed) return;
        if (chunk.type === "start" || chunk.type === "message-metadata" || chunk.type === "finish") {
          metadata = { ...metadata, ...chatMetadataSchema.optional().parse(chunk.messageMetadata) };
          output.enqueue({ ...chunk, messageMetadata: metadata });
        } else output.enqueue(chunk);
      };
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value.type === "data-topic") {
            const topic = topicSchema.parse(value.data);
            generationId = topic.streamId;
            // Stop can already be pending when the pool sees this announce.
            if (local.chat && !running.has(generationId)) running.set(generationId, controller);
            publish({ ...value, data: { ...topic, browserTitle: !!local.title } });
            continue;
          }
          if (value.type === "start") messageId = value.messageId;
          if (value.type !== "data-browser") {
            publish(value);
            continue;
          }
          if (!generationId || !messageId) throw new Error("Missing generation identity");
          const event = browserEventSchema.parse(value.data);
          const answer = event.kind === "text" || event.kind === "image";
          if (answer) {
            const active = running.get(generationId);
            if (answerStarted || (active && active !== controller)) throw new Error("Unexpected browser answer request");
            answerStarted = true;
            // Regeneration has no data-topic.
            running.set(generationId, controller);
          }
          const execution = {
            local, publish, messageId, startedAt: new Date(metadata.createdAt ?? Date.now()),
            signal: controller.signal, url: `/api/chat/generations/${encodeURIComponent(generationId)}/browser`,
          };
          void import("./execute").then(({ executeBrowserEvent }) => executeBrowserEvent(event, execution))
            .catch(() => {
              // Search, title and compression have their own bounded fallbacks.
              // A failed answer submission must release the direct generation.
              if (answer && !closed) {
                close();
                void reader.cancel().catch(() => undefined);
                output.error(new Error("Browser result unavailable"));
              }
            });
        }
        if (!closed) output.close();
      } catch (error) {
        if (!closed) output.error(error);
        void reader.cancel().catch(() => undefined);
      } finally {
        close();
      }
    },
    cancel(reason) {
      close();
      return reader.cancel(reason);
    },
  });
}
