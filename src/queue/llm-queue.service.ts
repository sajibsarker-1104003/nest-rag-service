import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  LLM_QUEUE,
  type EmbedAndStoreJob,
  type AgentRunJob,
  type ChatCompletionJob,
  type LlmJobPayload,
} from './llm.queue.js';

@Injectable()
export class LlmQueueService {
  private readonly logger = new Logger(LlmQueueService.name);

  constructor(@InjectQueue(LLM_QUEUE) private readonly queue: Queue<LlmJobPayload>) {}

  async enqueueEmbedAndStore(job: Omit<EmbedAndStoreJob, 'name'>) {
    const payload: EmbedAndStoreJob = { name: 'embed-and-store', ...job };
    const added = await this.queue.add('embed-and-store', payload, {
      jobId: job.requestId ? `embed-${job.requestId}` : undefined,
    });
    this.logger.log(`Enqueued embed-and-store id=${added.id} user=${job.userId}`);
    return added;
  }

  async enqueueAgentRun(job: Omit<AgentRunJob, 'name'>) {
    const payload: AgentRunJob = { name: 'agent-run', ...job };
    const added = await this.queue.add('agent-run', payload, {
      jobId: job.requestId ? `agent-${job.requestId}` : undefined,
    });
    this.logger.log(`Enqueued agent-run id=${added.id} user=${job.userId}`);
    return added;
  }

  async enqueueChat(job: Omit<ChatCompletionJob, 'name'>) {
    const payload: ChatCompletionJob = { name: 'chat-completion', ...job };
    const added = await this.queue.add('chat-completion', payload);
    this.logger.log(`Enqueued chat-completion id=${added.id} user=${job.userId}`);
    return added;
  }

  /** Health helper for ops. */
  async getJobCounts() {
    return this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  }
}
