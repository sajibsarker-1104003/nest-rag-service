/**
 * Lightweight OpenTelemetry tracing helpers for LLM + agent steps.
 * Safe no-op when the OTEL SDK is not started (no OTEL_EXPORTER_* env).
 *
 * Enable with e.g.:
 *   OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
 *   OTEL_SERVICE_NAME=nest-rag-service
 */
import { trace, context, SpanStatusCode, type Span, type Attributes } from '@opentelemetry/api';

const TRACER_NAME = 'nest-rag-service';

export function getTracer() {
  return trace.getTracer(TRACER_NAME, '0.1.0');
}

/** Start a span; returns a no-op-friendly span from the active tracer. */
export function startSpan(name: string, attributes?: Attributes): Span {
  return getTracer().startSpan(name, attributes ? { attributes } : undefined);
}

/** Run `fn` inside a span and end it (records exceptions). */
export async function withSpan<T>(
  name: string,
  attributes: Attributes | undefined,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const span = startSpan(name, attributes);
  try {
    const result = await context.with(trace.setSpan(context.active(), span), () => fn(span));
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (err) {
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: err instanceof Error ? err.message : String(err),
    });
    span.recordException(err instanceof Error ? err : new Error(String(err)));
    throw err;
  } finally {
    span.end();
  }
}

/** Optional SDK bootstrap — call once from main.ts when OTEL is configured. */
export async function initTracingIfConfigured(): Promise<void> {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) {
    return;
  }
  try {
    const { NodeSDK } = await import('@opentelemetry/sdk-node');
    const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');
    const { HttpInstrumentation } = await import('@opentelemetry/instrumentation-http');

    const sdk = new NodeSDK({
      serviceName: process.env.OTEL_SERVICE_NAME ?? 'nest-rag-service',
      traceExporter: new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, '')}/v1/traces` }),
      instrumentations: [new HttpInstrumentation()],
    });
    await sdk.start();
    // Best-effort shutdown on process exit
    const stop = () => {
      sdk.shutdown().catch(() => undefined);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  } catch (err) {
    // Missing optional packages or exporter failure must not block boot
    console.warn('[otel] init skipped:', err instanceof Error ? err.message : err);
  }
}
