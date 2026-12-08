import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { LLM_QUEUE, type LlmJobPayload } from './llm.queue.js';
import { withSpan } from '../telemetry/tracing.js';

/**
 * Skeleton processor for LLM-related background jobs.
 * Currently logs and acknowledges; wire AiService / AgentService here
 * when moving ingestion or long agent runs off the HTTP path.
 */
@Processor(LLM_QUEUE)
export class LlmProcessor extends WorkerHost {
  private readonly logger = new Logger(LlmProcessor.name);

  async process(job: Job<LlmJobPayload>): Promise<{ ok: boolean; jobName: string }> {
    const name = job.name || job.data?.name || 'unknown';
    return withSpan(
      `queue.llm.${name}`,
      {
        'messaging.system': 'bullmq',
        'messaging.destination': LLM_QUEUE,
        'job.id': String(job.id),
        'job.name': name,
        'job.attempts': job.attemptsMade,
      },
      async (span) => {
        this.logger.log(`Processing job ${job.id} name=${name} attempt=${job.attemptsMade}`);
        span.setAttribute('job.payload_keys', Object.keys(job.data ?? {}).join(','));

        switch (job.data?.name) {
          case 'embed-and-store':
            // Placeholder: inject AiService and call ingest(userId, content, source)
            this.logger.debug(
              `embed-and-store user=${job.data.userId} source=${job.data.source ?? 'n/a'}`,
            );
            break;
          case 'agent-run':
            this.logger.debug(`agent-run user=${job.data.userId}`);
            break;
          case 'chat-completion':
            this.logger.debug(`chat-completion user=${job.data.userId}`);
            break;
          default:
            this.logger.warn(`Unknown job payload for ${job.id}`);
        }

        return { ok: true, jobName: name };
      },
    );
  }
}
