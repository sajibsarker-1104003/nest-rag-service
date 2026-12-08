import {
  Body,
  Controller,
  Inject,
  Logger,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard.js';
import { AgentService } from './agent.service.js';
import { AgentAskDto } from './dto/agent.dto.js';

type AuthUser = { id: number; email: string; name: string | null };

function userId(req: Request): number {
  return (req.user as AuthUser).id;
}

@ApiTags('agent')
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('agent')
export class AgentController {
  private readonly logger = new Logger(AgentController.name);

  constructor(@Inject(AgentService) private readonly agent: AgentService) {}

  @Post('ask')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Ask with a tool-using agent (ReAct loop, hard limits, graceful tool timeouts)',
  })
  async ask(@Req() req: Request, @Body() dto: AgentAskDto) {
    this.logger.log(`agent.ask user=${userId(req)} q=${dto.question.slice(0, 80)}`);
    return this.agent.run(userId(req), dto.question);
  }
}
