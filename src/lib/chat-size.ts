export const CHAT_SIZE_COOKIE = "pika_chat_size";
export const CHAT_SIZE_STEPS = [1, 2, 3, 4];
export const DEFAULT_CHAT_SIZE = 2;

export function parseChatSize(value: string | undefined) {
  return CHAT_SIZE_STEPS.find((step) => String(step) === value) ?? DEFAULT_CHAT_SIZE;
}
