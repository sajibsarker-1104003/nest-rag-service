import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { LLM_QUEUE } from './llm.queue.js';
import { LlmProcessor } from './llm.processor.js';
import { LlmQueueService } from './llm-queue.service.js';

/**
 * Optional BullMQ wiring. Enabled when REDIS_HOST is set (docker-compose provides Redis).
 * Import QueueModule from AppModule to activate the worker + producer.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST') ?? '127.0.0.1',
          port: Number(config.get('REDIS_PORT') ?? 6379),
          password: config.get<string>('REDIS_PASSWORD') || undefined,
          maxRetriesPerRequest: null,
        },
      }),
    }),
    BullModule.registerQueue({
      name: LLM_QUEUE,
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 200,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    }),
  ],
  providers: [LlmProcessor, LlmQueueService],
  exports: [LlmQueueService, BullModule],
})
export class QueueModule {}
