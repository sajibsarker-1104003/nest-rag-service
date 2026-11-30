import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';

@ApiTags('app')
@Controller()
export class AppController {
  constructor(@Inject(AppService) private readonly appService: AppService) {}

  /** Liveness check: no database or model call, always cheap. */
  @Get('health')
  @ApiOperation({ summary: 'Liveness check' })
  health() {
    return this.appService.getHealth();
  }
}
