import { newId } from '../../core/ids.ts';
import { stableHash } from '../../core/hash.ts';
import { err, ok, type Result } from '../../core/result.ts';
import type { AppContext } from '../../app/context.ts';
import { emptyGraph, type ProcessGraph } from '../../domain/graph.ts';
import type {
  ProcessDefinition,
  ProcessVersion,
  ValidationResult,
} from '../../domain/model.ts';
import { validateGraph, type ValidationContext } from './graph-validator.ts';

export interface Actor {
  userId: string;
}

/**
 * Owns the process draft → validated → published → archived lifecycle.
 *
 * Core invariant (AGENTS.md §4.2): a published ProcessVersion is immutable.
 * Edits are only permitted on draft versions; publishing freezes the graph and
 * stamps an `immutableHash`. Every transition emits an AuditEvent.
 */
export class ProcessService {
  constructor(private readonly ctx: AppContext) {}

  /** Creates a process definition together with its initial empty draft version. */
  async createDefinition(input: {
    workspaceId: string;
    name: string;
    description?: string;
    actor: Actor;
  }): Promise<{ definition: ProcessDefinition; draft: ProcessVersion }> {
    const now = this.ctx.clock.now().toISOString();
    const definition = await this.ctx.store.processDefinitions.insert({
      id: newId('proc'),
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description ?? '',
      status: 'draft',
      currentDraftVersionId: null,
      latestPublishedVersionId: null,
      createdAt: now,
      updatedAt: now,
    });

    const draft = await this.insertDraft(definition, 1, emptyGraph(), now);
    await this.ctx.store.processDefinitions.update(definition.id, {
      currentDraftVersionId: draft.id,
    });

    await this.ctx.audit.record({
      workspaceId: input.workspaceId,
      actorType: 'user',
      actorId: input.actor.userId,
      eventType: 'process.created',
      entityType: 'ProcessDefinition',
      entityId: definition.id,
      after: definition,
    });

    return {
      definition: await this.ctx.store.processDefinitions.require(definition.id),
      draft,
    };
  }

  /** Replaces the graph of a draft version. Published versions are rejected. */
  async updateDraftGraph(
    versionId: string,
    graph: ProcessGraph,
    actor: Actor,
  ): Promise<Result<ProcessVersion>> {
    const version = await this.ctx.store.processVersions.require(versionId);
    if (version.status !== 'draft') {
      return err(`version_not_editable: status is "${version.status}"`);
    }
    const before = version.graph;
    const updated = await this.ctx.store.processVersions.update(versionId, {
      graph,
      // Editing invalidates any prior validation result.
      validationResult: null,
      updatedAt: this.ctx.clock.now().toISOString(),
    });
    await this.ctx.audit.record({
      workspaceId: version.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      eventType: 'draft.edited',
      entityType: 'ProcessVersion',
      entityId: versionId,
      before: { nodeCount: before.nodes.length },
      after: { nodeCount: graph.nodes.length },
    });
    return ok(updated);
  }

  /** Validates a draft and, if valid, transitions it to `validated`. */
  async validateDraft(
    versionId: string,
    actor: Actor,
  ): Promise<Result<ValidationResult>> {
    const version = await this.ctx.store.processVersions.require(versionId);
    if (version.status !== 'draft' && version.status !== 'validated') {
      return err(`version_not_validatable: status is "${version.status}"`);
    }
    const context = await this.buildValidationContext(version.workspaceId);
    const result = validateGraph(version.graph, context);

    await this.ctx.store.processVersions.update(versionId, {
      validationResult: result,
      status: result.valid ? 'validated' : 'draft',
      updatedAt: this.ctx.clock.now().toISOString(),
    });
    await this.ctx.audit.record({
      workspaceId: version.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      eventType: 'process.validated',
      entityType: 'ProcessVersion',
      entityId: versionId,
      after: { valid: result.valid, issueCount: result.issues.length },
    });
    return ok(result);
  }

  /** Publishes a version: validates, freezes the graph, and stamps a hash. */
  async publish(
    versionId: string,
    actor: Actor,
  ): Promise<Result<ProcessVersion>> {
    const version = await this.ctx.store.processVersions.require(versionId);
    if (version.status === 'published') {
      return err('already_published');
    }
    if (version.status === 'archived') {
      return err('cannot_publish_archived');
    }

    const context = await this.buildValidationContext(version.workspaceId);
    const result = validateGraph(version.graph, context);
    if (!result.valid) {
      await this.ctx.store.processVersions.update(versionId, {
        validationResult: result,
      });
      return err(
        `validation_failed: ${result.issues.map((i) => i.code).join(', ')}`,
      );
    }

    const now = this.ctx.clock.now().toISOString();
    const immutableHash = stableHash({
      graph: version.graph,
      variablesSchema: version.variablesSchema,
      versionNumber: version.versionNumber,
    });
    const published = await this.ctx.store.processVersions.update(versionId, {
      status: 'published',
      validationResult: result,
      immutableHash,
      publishedAt: now,
      publishedBy: actor.userId,
      updatedAt: now,
    });
    await this.ctx.store.processDefinitions.update(version.processDefinitionId, {
      status: 'published',
      latestPublishedVersionId: versionId,
      updatedAt: now,
    });

    await this.ctx.audit.record({
      workspaceId: version.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      eventType: 'version.published',
      entityType: 'ProcessVersion',
      entityId: versionId,
      after: { versionNumber: published.versionNumber, immutableHash },
    });
    return ok(published);
  }

  /** Creates a new editable draft seeded from the latest published version. */
  async createDraftFromPublished(
    definitionId: string,
    actor: Actor,
  ): Promise<Result<ProcessVersion>> {
    const definition =
      await this.ctx.store.processDefinitions.require(definitionId);
    if (!definition.latestPublishedVersionId) {
      return err('no_published_version');
    }
    const source = await this.ctx.store.processVersions.require(
      definition.latestPublishedVersionId,
    );
    const versions = await this.ctx.store.processVersions.list(
      (v) => v.processDefinitionId === definitionId,
    );
    const nextNumber =
      Math.max(...versions.map((v) => v.versionNumber)) + 1;

    const now = this.ctx.clock.now().toISOString();
    const draft = await this.insertDraft(
      definition,
      nextNumber,
      structuredClone(source.graph),
      now,
    );
    await this.ctx.store.processDefinitions.update(definitionId, {
      currentDraftVersionId: draft.id,
      updatedAt: now,
    });
    await this.ctx.audit.record({
      workspaceId: definition.workspaceId,
      actorType: 'user',
      actorId: actor.userId,
      eventType: 'draft.created_from_published',
      entityType: 'ProcessVersion',
      entityId: draft.id,
      metadata: { fromVersion: source.versionNumber, newVersion: nextNumber },
    });
    return ok(draft);
  }

  /**
   * Verifies a published version has not been tampered with by recomputing its
   * content hash. Returns false if the stored graph no longer matches.
   */
  async verifyIntegrity(versionId: string): Promise<boolean> {
    const version = await this.ctx.store.processVersions.require(versionId);
    if (version.status !== 'published' || !version.immutableHash) return false;
    const recomputed = stableHash({
      graph: version.graph,
      variablesSchema: version.variablesSchema,
      versionNumber: version.versionNumber,
    });
    return recomputed === version.immutableHash;
  }

  private async insertDraft(
    definition: ProcessDefinition,
    versionNumber: number,
    graph: ProcessGraph,
    now: string,
  ): Promise<ProcessVersion> {
    return this.ctx.store.processVersions.insert({
      id: newId('pv'),
      workspaceId: definition.workspaceId,
      processDefinitionId: definition.id,
      versionNumber,
      status: 'draft',
      graph,
      variablesSchema: {},
      validationResult: null,
      immutableHash: null,
      publishedAt: null,
      publishedBy: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  private async buildValidationContext(
    workspaceId: string,
  ): Promise<ValidationContext> {
    const forms = await this.ctx.store.forms.list(
      (f) => f.workspaceId === workspaceId,
    );
    const agents = await this.ctx.store.agentDefinitions.list(
      (a) => a.workspaceId === workspaceId,
    );
    return {
      formDefinitionIds: new Set(forms.map((f) => f.id)),
      agentDefinitionIds: new Set(agents.map((a) => a.id)),
    };
  }
}
