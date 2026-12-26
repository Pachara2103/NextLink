import { getJson, postStream } from "@/lib/services/http";
import type {
  AgentEvent,
  AgentHandlers,
  AgentStep,
  ChatMessage,
  ChatThread,
  ChatThreadHistory,
} from "@/types/agent";
import type { ListResponse } from "@/types";

/**
 * คุณขวัญใจ — `/api/v1/agent`.
 *
 * `ask` is the one that matters: it POSTs the question and then reads the
 * response body as it arrives, so the panel can show *which* step the agent is
 * on. Every frame is one Server-Sent Event, in this order:
 *
 *     event: thread   {"threadId":"…","title":"…"}          always first
 *     event: step     {"key":"tool-…","label":"กำลังค้นหาบุคคล: บาส","state":"active"}
 *     …               one per change, as the agent calls tools
 *     event: answer   the saved ChatMessage
 *
 * Send `threadId` to continue a conversation; leave it out to start a new one.
 */

/** Turns one raw SSE frame into an AgentEvent, or null if it is not one. */
function parseFrame(frame: string): AgentEvent | null {
  let name = "message";
  const dataLines: string[] = [];

  for (const line of frame.split("\n")) {
    // ":" opens a comment frame — the server sends one to flush the headers.
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) name = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }

  if (dataLines.length === 0) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(dataLines.join("\n"));
  } catch {
    return null;
  }

  switch (name) {
    case "thread": {
      const thread = payload as { threadId: string; title: string };
      return { type: "thread", threadId: thread.threadId, title: thread.title };
    }
    case "step":
      return { type: "step", step: payload as AgentStep };
    case "answer":
      return { type: "answer", message: payload as ChatMessage };
    case "error":
      return {
        type: "error",
        message:
          (payload as { message?: string }).message ??
          "เกิดข้อผิดพลาดในการประมวลผล",
      };
    default:
      return null;
  }
}

export const agentService = {
  /** One conversation; the latest when no id is given. */
  history: async (threadId?: string): Promise<ChatThreadHistory> => {
    const query = threadId ? `?threadId=${encodeURIComponent(threadId)}` : "";
    const body = await getJson<ChatThreadHistory>(
      `/api/v1/chat_histories${query}`,
    );
    return body ?? { thread: null, items: [], total: 0 };
  },

  /** Every conversation of the signed-in user, latest first. */
  threads: async (): Promise<ChatThread[]> => {
    const body = await getJson<ListResponse<ChatThread>>(
      "/api/v1/chat_histories/threads",
    );
    return body?.items ?? [];
  },


  ask: async (
    question: string,
    threadId: string | null,
    handlers: AgentHandlers = {},
    signal?: AbortSignal,
  ): Promise<ChatMessage> => {
    const stream = await postStream(
      "/api/v1/agent/call/stream",
      threadId ? { question, threadId } : { question },
      signal,
    );

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let answer: ChatMessage | null = null;

    const handle = (frame: string) => {
      const event = parseFrame(frame);
      if (!event) return;
      if (event.type === "thread") handlers.onThread?.(event.threadId, event.title);
      else if (event.type === "step") handlers.onStep?.(event.step);
      else if (event.type === "answer") answer = event.message;
      else if (event.type === "error") throw new Error(event.message);
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let cut = buffer.indexOf("\n\n");
        while (cut !== -1) {
          handle(buffer.slice(0, cut));
          buffer = buffer.slice(cut + 2);
          cut = buffer.indexOf("\n\n");
        }
      }
      if (buffer.trim()) handle(buffer);
    } finally {
      // Frees the connection whether we finished, threw, or were aborted.
      reader.cancel().catch(() => {});
    }

    if (!answer) {
      throw new Error("ไม่ได้รับคำตอบจากระบบ กรุณาลองใหม่อีกครั้ง");
    }
    return answer;
  },
};
