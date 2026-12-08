import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AiService } from './ai.service.js';
import { AskDto, IngestDto } from './dto/ai.dto.js';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard.js';
import { streamErrorMessage } from './llm-errors.js';

/** Set by JwtStrategy.validate(). */
type AuthUser = { id: number; email: string; name: string | null };

function userId(req: Request): number {
  return (req.user as AuthUser).id;
}

@ApiTags('ai')
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('ai')
export class AiController {
  private readonly logger = new Logger(AiController.name);

  constructor(@Inject(AiService) private readonly ai: AiService) {}

  @Post('documents')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Ingest a document (chunk + embed + store)' })
  ingest(@Req() req: Request, @Body() dto: IngestDto) {
    return this.ai.ingest(userId(req), dto.content, dto.source);
  }

  @Post('ask')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Ask a question using stored documents' })
  ask(@Req() req: Request, @Body() dto: AskDto) {
    return this.ai.ask(userId(req), dto.question);
  }

  @Post('ask/stream')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Ask a question, answer streamed over SSE' })
  async askStream(@Req() req: Request, @Body() dto: AskDto, @Res() res: Response) {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    // If the client disconnects, cancel the upstream LLM request.
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });

    try {
      for await (const ev of this.ai.askStream(userId(req), dto.question, ac.signal)) {
        res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        this.logger.error(
          `ask_stream failed: ${err instanceof Error ? err.message : String(err)}`,
          err instanceof Error ? err.stack : undefined,
        );
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: streamErrorMessage(err) })}\n\n`,
        );
      }
    } finally {
      res.end();
    }
  }
}