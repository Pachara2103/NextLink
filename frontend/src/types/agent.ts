export type ChatRole = "user" | "ai";

/** `ok` = a normal answer; `error` = the run failed and the message says so. */
export type ChatStatus = "ok" | "error";

/** One row of `chat_histories` as the backend returns it. */
export interface ChatMessage {
  id: number;
  threadId: string;
  role: ChatRole;
  message: string;
  status: ChatStatus;
  /** Only AI rows have token counts; questions read null. */
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  createdAt: string;
}

/** One conversation (`chat_threads`). */
export interface ChatThread {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  totalTokens: number;
}

/** `GET /chat_histories`: one thread (the latest when none is named). */
export interface ChatThreadHistory {
  thread: ChatThread | null;
  items: ChatMessage[];
  total: number;
}

/**
 * There is no fixed plan any more: the agent decides which tools to call, and
 * every call becomes a line of its own ("กำลังค้นหาบุคคล: บาส"). A step with a
 * key already on screen updates that line; a new key appends one.
 * Backend: `ai/services/ai.py`.
 *
 *   think-<n>        the model is thinking (round n)
 *   tool-<call id>   one tool call
 */
export type AgentStepState = "active" | "done" | "error";

export interface AgentStep {
  key: string;
  label: string;
  state: AgentStepState;
}

/** What one frame of `POST /agent/call/stream` means, after parsing. */
export type AgentEvent =
  | { type: "thread"; threadId: string; title: string }
  | { type: "step"; step: AgentStep }
  | { type: "answer"; message: ChatMessage }
  | { type: "error"; message: string };

/** Callbacks `agentService.ask` fires as the run reports in. */
export interface AgentHandlers {
  /** First frame of every run; a new conversation learns its id here. */
  onThread?: (threadId: string, title: string) => void;
  onStep?: (step: AgentStep) => void;
}
