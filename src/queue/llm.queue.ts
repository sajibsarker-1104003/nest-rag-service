/**
 * BullMQ queue names and job payload types for async LLM / embedding work.
 * Wire a processor when you want ingestion or long agent runs off the request path.
 */
export const LLM_QUEUE = 'llm';

export type LlmJobName = 'embed-and-store' | 'agent-run' | 'chat-completion';

export type EmbedAndStoreJob = {
  name: 'embed-and-store';
  userId: number;
  content: string;
  source?: string;
  requestId?: string;
};

export type AgentRunJob = {
  name: 'agent-run';
  userId: number;
  question: string;
  requestId?: string;
};

export type ChatCompletionJob = {
  name: 'chat-completion';
  userId: number;
  messages: { role: string; content: string }[];
  model?: string;
  requestId?: string;
};

export type LlmJobPayload = EmbedAndStoreJob | AgentRunJob | ChatCompletionJob;
