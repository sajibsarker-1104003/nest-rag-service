import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { UserModule } from './user/user.module.js';
import { AiModule } from './ai/ai.module.js';
import { AgentModule } from './agent/agent.module.js';
import { QueueModule } from './queue/queue.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

function optionalObserveModule(): DynamicModule[] {
  if (!process.env.OBSERVE_APP_KEY || !process.env.OBSERVE_APP_SECRET) {
    return [];
  }
  return [
    ObserveModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        appKey: config.getOrThrow('OBSERVE_APP_KEY'),
        appSecret: config.getOrThrow('OBSERVE_APP_SECRET'),
        serviceId: 'ai-backend-phase1',
      }),
    }),
  ];
}

/** BullMQ is optional: set DISABLE_QUEUE=1 to skip worker registration. */
function optionalQueueModule(): Array<Type<unknown> | DynamicModule> {
  if (
    process.env.DISABLE_QUEUE === '1' ||
    process.env.DISABLE_QUEUE === 'true'
  ) {
    return [];
  }
  return [QueueModule];
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
      { name: 'ai', ttl: 60_000, limit: 120 },
    ]),
    ...optionalObserveModule(),
    ...optionalQueueModule(),
    PrismaModule,
    AuthModule,
    UserModule,
    AiModule,
    AgentModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
