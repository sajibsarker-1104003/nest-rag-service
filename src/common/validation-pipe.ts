import { ValidationPipe } from '@nestjs/common';

/**
 * Global validation for every DTO (class-validator decorators + @Transform).
 * `transform: true` is required for the `@Transform(trim)` decorators to run.
 * `whitelist` is on, so properties without a validator are dropped; every DTO
 * property therefore needs at least one class-validator decorator (IsOptional counts).
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({ transform: true, whitelist: true });
}
