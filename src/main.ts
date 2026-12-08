import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module.js';
import { createValidationPipe } from './common/validation-pipe.js';
import { initTracingIfConfigured } from './telemetry/tracing.js';

async function bootstrap() {
  await initTracingIfConfigured();

  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  // Without this pipe the class-validator decorators in the DTOs do nothing.
  app.useGlobalPipes(createValidationPipe());

  const config = new DocumentBuilder()
    .setTitle('AI Backend Phase 1+2')
    .setDescription('RAG Q&A + tool-using Agent API')
    .setVersion('1.1')
    .addTag('ai')
    .addTag('agent')
    .addTag('user')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        in: 'header',
      },
      'access-token',
    )
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, documentFactory);

  await app.listen(process.env.PORT ?? 8080);
}
bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
