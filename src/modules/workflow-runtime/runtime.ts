import { newId } from '../../core/ids.ts';
import { err, ok, type Result } from '../../core/result.ts';
import type { AppContext } from '../../app/context.ts';
import type { GraphNode, ProcessGraph } from '../../domain/graph.ts';
import { WAITING_NODE_TYPES, type ApprovalDecision } from '../../domain/enums.ts';
import type {
  StepRun,
  WorkflowRun,
  WorkItem,
} from '../../domain/model.ts';
import { evaluateCondition } from './conditions.ts';

/**
 * Context handed to a pluggable node action executor (AI agent actions,
 * connectors). Executors return structured output that the runtime stores in run
 * variables — they never mutate run/step state directly (AGENTS.md §4.1).
 */
export interface ActionExecutionContext {
  ctx: AppContext;
  run: WorkflowRun;
  node: GraphNode;
  stepRun: StepRun;
  variables: Record<string, unknown>;
}

export interface ActionExecutor {
  execute(
    context: ActionExecutionContext,
  ): Promise<Result<{ output: Record<string, unknown> }>>;
}

export interface RuntimeOptions {
  aiExecutor?: ActionExecutor;
  connectorExecutor?: ActionExecutor;
}

/** Internal step outcome that drives the single-token execution loop. */
type StepOutcome =
  | { kind: 'advance'; next: string | null }
  | { kind: 'wait' }
  | { kind: 'end' }
  | { kind: 'failed'; error: string };

/**
 * The deterministic workflow execution engine. It advances a single control
 * token through the published graph, persists every step transition, pauses at
 * human tasks, and resumes on task completion. AI/connector side effects are
 * delegated to injected executors so the engine core stays deterministic and
 * testable (AGENTS.md §8.3).
 */
export class WorkflowRuntime {
  constructor(
    private readonly ctx: AppContext,
    private readonly options: RuntimeOptions = {},
  ) {}

  /** Starts a run from the latest published version of a process definition. */
  async startRun(input: {
    processDefinitionId: string;
    startedBy: string;
    variables?: Record<string, unknown>;
  }): Promise<Result<WorkflowRun>> {
    const definition = await this.ctx.store.processDefinitions.require(
      input.processDefinitionId,
    );
    if (!definition.latestPublishedVersionId) {
      return err('no_published_version');
    }
    const version = await this.ctx.store.processVersions.require(
      definition.latestPublishedVersionId,
    );
    const start = version.graph.nodes.find((n) => n.type === 'start');
    if (!start) return err('no_start_node');

    const now = this.ctx.clock.now().toISOString();
    const run = await this.ctx.store.workflowRuns.insert({
      id: newId('run'),
      workspaceId: version.workspaceId,
      processDefinitionId: definition.id,
      processVersionId: version.id,
      status: 'running',
      startedBy: input.startedBy,
      variables: input.variables ?? {},
      currentNodeIds: [start.id],
      startedAt: now,
      completedAt: null,
      error: null,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'user',
      actorId: input.startedBy,
      eventType: 'run.started',
      entityType: 'WorkflowRun',
      entityId: run.id,
      workflowRunId: run.id,
      metadata: { processVersionId: version.id },
    });

    await this.drive(run.id, version.graph);
    return ok(await this.ctx.store.workflowRuns.require(run.id));
  }

  /**
   * Completes a waiting work item (form/human/approval task), records its result
   * into run variables, and resumes execution.
   */
  async completeWorkItem(input: {
    workItemId: string;
    actor: { userId: string };
    result: Record<string, unknown>;
    decision?: ApprovalDecision;
  }): Promise<Result<WorkflowRun>> {
    const workItem = await this.ctx.store.workItems.require(input.workItemId);
    if (workItem.status !== 'open' && workItem.status !== 'claimed') {
      return err(`work_item_not_open: status is "${workItem.status}"`);
    }
    const run = await this.ctx.store.workflowRuns.require(workItem.workflowRunId);
    if (run.status !== 'waiting') {
      return err(`run_not_waiting: status is "${run.status}"`);
    }
    const version = await this.ctx.store.processVersions.require(
      run.processVersionId,
    );
    const node = this.nodeById(version.graph, workItem.nodeId);
    if (!node) return err('node_not_found');

    const now = this.ctx.clock.now().toISOString();
    const payload: Record<string, unknown> = { ...input.result };
    if (node.type === 'approval_task') {
      payload.decision = input.decision ?? 'approve';
    }

    // Store the task output under its configured key.
    const outputKey = this.outputKey(node);
    const variables = { ...run.variables, [outputKey]: payload };

    await this.ctx.store.workItems.update(workItem.id, {
      status: 'completed',
      result: payload,
      decision: node.type === 'approval_task' ? payload.decision as ApprovalDecision : null,
      completedBy: input.actor.userId,
      completedAt: now,
    });
    await this.ctx.store.stepRuns.update(workItem.stepRunId, {
      status: 'completed',
      output: payload,
      completedAt: now,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'user',
      actorId: input.actor.userId,
      eventType: 'task.completed',
      entityType: 'WorkItem',
      entityId: workItem.id,
      workflowRunId: run.id,
      stepRunId: workItem.stepRunId,
      after: { nodeId: node.id, decision: payload.decision ?? null },
    });

    const next = this.selectOutgoing(version.graph, node.id, variables);
    await this.ctx.store.workflowRuns.update(run.id, {
      variables,
      status: 'running',
      currentNodeIds: next ? [next] : [],
    });
    if (!next) {
      await this.failRun(run.id, `no_outgoing_edge_from:${node.id}`);
      return ok(await this.ctx.store.workflowRuns.require(run.id));
    }

    await this.drive(run.id, version.graph);
    return ok(await this.ctx.store.workflowRuns.require(run.id));
  }

  // --- internal driver -----------------------------------------------------

  private async drive(runId: string, graph: ProcessGraph): Promise<void> {
    // Bounded loop guards against accidental cycles in MVP graphs.
    for (let guard = 0; guard < 10_000; guard++) {
      const run = await this.ctx.store.workflowRuns.require(runId);
      if (run.status !== 'running') return;
      const nodeId = run.currentNodeIds[0];
      if (!nodeId) {
        await this.failRun(runId, 'no_current_node');
        return;
      }
      const node = this.nodeById(graph, nodeId);
      if (!node) {
        await this.failRun(runId, `node_not_found:${nodeId}`);
        return;
      }

      const outcome = await this.enterNode(run, node, graph);
      switch (outcome.kind) {
        case 'wait':
          await this.ctx.store.workflowRuns.update(runId, {
            status: 'waiting',
            currentNodeIds: [node.id],
          });
          return;
        case 'end':
          await this.completeRun(runId);
          return;
        case 'failed':
          await this.failRun(runId, outcome.error);
          return;
        case 'advance':
          if (!outcome.next) {
            await this.failRun(runId, `no_outgoing_edge_from:${node.id}`);
            return;
          }
          await this.ctx.store.workflowRuns.update(runId, {
            currentNodeIds: [outcome.next],
          });
          break;
      }
    }
    await this.failRun(runId, 'execution_step_limit_exceeded');
  }

  private async enterNode(
    run: WorkflowRun,
    node: GraphNode,
    graph: ProcessGraph,
  ): Promise<StepOutcome> {
    const now = this.ctx.clock.now().toISOString();
    const stepRun = await this.ctx.store.stepRuns.insert({
      id: newId('step'),
      workflowRunId: run.id,
      workspaceId: run.workspaceId,
      nodeId: node.id,
      nodeType: node.type,
      status: 'running',
      input: { ...run.variables },
      output: null,
      error: null,
      attempt: 1,
      startedAt: now,
      completedAt: null,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'system',
      actorId: null,
      eventType: 'node.entered',
      entityType: 'StepRun',
      entityId: stepRun.id,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      metadata: { nodeId: node.id, nodeType: node.type },
    });

    if (node.type === 'end') {
      await this.completeStep(stepRun.id, {});
      return { kind: 'end' };
    }

    if (WAITING_NODE_TYPES.includes(node.type)) {
      await this.createWorkItem(run, node, stepRun);
      await this.ctx.store.stepRuns.update(stepRun.id, { status: 'waiting' });
      return { kind: 'wait' };
    }

    if (node.type === 'ai_agent_action' || node.type === 'webhook_action') {
      const executor =
        node.type === 'ai_agent_action'
          ? this.options.aiExecutor
          : this.options.connectorExecutor;
      if (!executor) {
        await this.failStep(stepRun.id, `no_executor_for:${node.type}`);
        return this.applyFailurePolicy(node, graph, `no_executor_for:${node.type}`);
      }
      const freshRun = await this.ctx.store.workflowRuns.require(run.id);
      const result = await executor.execute({
        ctx: this.ctx,
        run: freshRun,
        node,
        stepRun,
        variables: freshRun.variables,
      });
      if (!result.ok) {
        await this.failStep(stepRun.id, result.error);
        return this.applyFailurePolicy(node, graph, result.error);
      }
      const outputKey = this.outputKey(node);
      const variables = { ...freshRun.variables, [outputKey]: result.value.output };
      await this.ctx.store.workflowRuns.update(run.id, { variables });
      await this.completeStep(stepRun.id, result.value.output);
      return { kind: 'advance', next: this.selectOutgoing(graph, node.id, variables) };
    }

    // start / condition / notification: synchronous, deterministic nodes.
    let output: Record<string, unknown> = {};
    if (node.type === 'notification') {
      output = {
        delivered: true,
        channel: node.config.channel ?? 'in_app',
        message: node.config.message ?? '',
        idempotencyKey: `${run.id}:${node.id}`,
      };
      await this.ctx.audit.record({
        workspaceId: run.workspaceId,
        actorType: 'system',
        actorId: null,
        eventType: 'notification.sent',
        entityType: 'StepRun',
        entityId: stepRun.id,
        workflowRunId: run.id,
        stepRunId: stepRun.id,
        metadata: { channel: output.channel },
      });
    }
    await this.completeStep(stepRun.id, output);
    return { kind: 'advance', next: this.selectOutgoing(graph, node.id, run.variables) };
  }

  private applyFailurePolicy(
    node: GraphNode,
    graph: ProcessGraph,
    error: string,
  ): StepOutcome {
    const policy = node.config.failurePolicy;
    if (policy === 'continue') {
      return { kind: 'advance', next: this.selectOutgoing(graph, node.id, {}) };
    }
    // 'route_to_failure' would pick a failure edge; MVP treats it as fail_run.
    return { kind: 'failed', error };
  }

  private async createWorkItem(
    run: WorkflowRun,
    node: GraphNode,
    stepRun: StepRun,
  ): Promise<WorkItem> {
    const now = this.ctx.clock.now().toISOString();
    const showFrom = node.config.showRecommendationFrom;
    const context =
      typeof showFrom === 'string' && showFrom in run.variables
        ? { recommendation: run.variables[showFrom] }
        : null;
    const workItem = await this.ctx.store.workItems.insert({
      id: newId('wi'),
      workspaceId: run.workspaceId,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      nodeId: node.id,
      nodeType: node.type,
      title: node.name,
      status: 'open',
      assignedToUserId: null,
      assignedToRoleId:
        typeof node.config.assignToRoleName === 'string'
          ? node.config.assignToRoleName
          : null,
      formDefinitionId:
        typeof node.config.formDefinitionId === 'string'
          ? node.config.formDefinitionId
          : null,
      context,
      result: null,
      decision: null,
      completedBy: null,
      dueAt: null,
      createdAt: now,
      completedAt: null,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'system',
      actorId: null,
      eventType: 'task.assigned',
      entityType: 'WorkItem',
      entityId: workItem.id,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      metadata: { nodeType: node.type, assignedToRole: workItem.assignedToRoleId },
    });
    return workItem;
  }

  // --- helpers -------------------------------------------------------------

  private selectOutgoing(
    graph: ProcessGraph,
    nodeId: string,
    variables: Record<string, unknown>,
  ): string | null {
    const outs = graph.edges.filter((e) => e.source === nodeId);
    for (const edge of outs) {
      if (edge.condition && evaluateCondition(edge.condition, variables)) {
        return edge.target;
      }
    }
    const def = outs.find((e) => e.isDefault);
    if (def) return def.target;
    const unconditional = outs.find((e) => !e.condition && !e.isDefault);
    return unconditional ? unconditional.target : null;
  }

  private outputKey(node: GraphNode): string {
    return typeof node.config.outputKey === 'string'
      ? node.config.outputKey
      : node.id;
  }

  private nodeById(graph: ProcessGraph, id: string): GraphNode | undefined {
    return graph.nodes.find((n) => n.id === id);
  }

  private async completeStep(
    stepRunId: string,
    output: Record<string, unknown>,
  ): Promise<void> {
    const now = this.ctx.clock.now().toISOString();
    const step = await this.ctx.store.stepRuns.update(stepRunId, {
      status: 'completed',
      output,
      completedAt: now,
    });
    await this.ctx.audit.record({
      workspaceId: step.workspaceId,
      actorType: 'system',
      actorId: null,
      eventType: 'node.exited',
      entityType: 'StepRun',
      entityId: stepRunId,
      workflowRunId: step.workflowRunId,
      stepRunId,
      metadata: { nodeId: step.nodeId, status: 'completed' },
    });
  }

  private async failStep(stepRunId: string, error: string): Promise<void> {
    const now = this.ctx.clock.now().toISOString();
    await this.ctx.store.stepRuns.update(stepRunId, {
      status: 'failed',
      error,
      completedAt: now,
    });
  }

  private async completeRun(runId: string): Promise<void> {
    const now = this.ctx.clock.now().toISOString();
    const run = await this.ctx.store.workflowRuns.update(runId, {
      status: 'completed',
      currentNodeIds: [],
      completedAt: now,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'system',
      actorId: null,
      eventType: 'run.completed',
      entityType: 'WorkflowRun',
      entityId: runId,
      workflowRunId: runId,
    });
  }

  private async failRun(runId: string, error: string): Promise<void> {
    const now = this.ctx.clock.now().toISOString();
    const run = await this.ctx.store.workflowRuns.update(runId, {
      status: 'failed',
      error,
      completedAt: now,
    });
    await this.ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'system',
      actorId: null,
      eventType: 'run.failed',
      entityType: 'WorkflowRun',
      entityId: runId,
      workflowRunId: runId,
      metadata: { error },
    });
  }
}
