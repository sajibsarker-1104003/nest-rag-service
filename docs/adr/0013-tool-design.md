# ADR-0013: Agent tool design and identity

## Status
Accepted (Phase 2)

## Context
Phase 2 requires 3–5 tools that an agent can call, with parameter validation, timeouts and retries. Tools must respect document ownership (ADR-0009).

## Decision
- Tools are plain objects implementing `ToolDefinition` (name, description, Zod schema, timeoutMs, maxRetries, execute).
- Validation is done with Zod inside `execute`; invalid args return `{ ok: false, error }` to the model instead of throwing.
- Each tool receives a `ToolContext` with `userId` so ownership filters stay inside the tool.
- Timeouts are enforced with `AbortController` + `setTimeout`; on timeout the tool returns a structured error and the agent loop continues (graceful failure).
- Initial tools: `search_documents` (semantic, reuses retrieval), `list_documents`, `get_document`.

## Consequences
- Adding a tool is local: new file + register in `AgentService` constructor.
- The model always sees a JSON result, never a raw exception, so it can recover.
- User isolation is enforced at the tool boundary, not only at the controller.
