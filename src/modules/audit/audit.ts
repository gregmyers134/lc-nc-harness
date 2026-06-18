import type { Clock } from '../../core/clock.ts';
import { newId } from '../../core/ids.ts';
import type { Store } from '../../persistence/store.ts';
import type { ActorType } from '../../domain/enums.ts';
import type { AuditEvent } from '../../domain/model.ts';

/**
 * Append-only audit recorder. Audit is a first-class platform feature: every
 * meaningful transition emits an immutable AuditEvent (AGENTS.md §4.3). Services
 * depend on this interface rather than writing the collection directly, so the
 * audit contract stays uniform.
 */
export interface AuditInput {
  workspaceId: string;
  actorType: ActorType;
  actorId: string | null;
  eventType: string;
  entityType: string;
  entityId: string;
  workflowRunId?: string | null;
  stepRunId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}

export class AuditRecorder {
  constructor(
    private readonly store: Store,
    private readonly clock: Clock,
  ) {}

  async record(input: AuditInput): Promise<AuditEvent> {
    const event: AuditEvent = {
      id: newId('aud'),
      workspaceId: input.workspaceId,
      actorType: input.actorType,
      actorId: input.actorId,
      eventType: input.eventType,
      entityType: input.entityType,
      entityId: input.entityId,
      workflowRunId: input.workflowRunId ?? null,
      stepRunId: input.stepRunId ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      metadata: input.metadata ?? {},
      createdAt: this.clock.now().toISOString(),
    };
    return this.store.auditEvents.insert(event);
  }

  /** Returns events for a workflow run in chronological order. */
  async timelineForRun(workflowRunId: string): Promise<AuditEvent[]> {
    const events = await this.store.auditEvents.list(
      (e) => e.workflowRunId === workflowRunId,
    );
    return events.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
