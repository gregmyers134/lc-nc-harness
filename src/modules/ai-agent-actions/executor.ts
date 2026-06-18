import { newId } from '../../core/ids.ts';
import { err, ok, type Result } from '../../core/result.ts';
import type {
  ActionExecutionContext,
  ActionExecutor,
} from '../workflow-runtime/runtime.ts';
import type { AgentDefinition, AgentRun } from '../../domain/model.ts';
import type { AgentRunStatus } from '../../domain/enums.ts';
import type { LLMProvider } from './provider.ts';
import { buildZodSchema, type JsonSchema } from './schema.ts';
import { renderTemplate } from './prompt.ts';
import { readPath } from '../workflow-runtime/conditions.ts';

const TOKEN_COST_USD = 0.000002; // flat mock rate per token

/**
 * Executes an `ai_agent_action` node as a governed workflow action. It validates
 * input, renders prompts from templates (treating data as data), calls the LLM
 * provider abstraction, validates structured output, enforces the tool
 * allowlist, and records an AgentRun. It NEVER mutates workflow state directly —
 * it returns structured output for the runtime to act on (AGENTS.md §9).
 */
export class AgentActionExecutor implements ActionExecutor {
  constructor(private readonly providers: Record<string, LLMProvider>) {}

  async execute(
    context: ActionExecutionContext,
  ): Promise<Result<{ output: Record<string, unknown> }>> {
    const { ctx, run, node, stepRun, variables } = context;
    const agentDefId = node.config.agentDefinitionId;
    if (typeof agentDefId !== 'string') {
      return err('ai_action_missing_agent_definition');
    }
    const agent = await ctx.store.agentDefinitions.require(agentDefId);
    const provider = this.providers[agent.provider];
    if (!provider) {
      return this.fail(context, agent, {}, `unknown_provider:${agent.provider}`);
    }

    // Build the AI input strictly from the configured mapping — the AI only sees
    // what the process designer explicitly passed it.
    const mapping = (node.config.inputMapping ?? {}) as Record<string, string>;
    const input: Record<string, unknown> = {};
    for (const [target, sourcePath] of Object.entries(mapping)) {
      input[target] = readPath(variables, sourcePath);
    }

    // Validate input against the declared input schema, if any.
    if (hasProperties(agent.inputSchema)) {
      const parsed = buildZodSchema(agent.inputSchema as JsonSchema).safeParse(input);
      if (!parsed.success) {
        return this.fail(context, agent, input, 'input_schema_invalid', 'failed');
      }
    }

    const now = ctx.clock.now().toISOString();
    await ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'ai_agent',
      actorId: agent.id,
      eventType: 'ai.action.started',
      entityType: 'StepRun',
      entityId: stepRun.id,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      metadata: { agent: agent.name, provider: agent.provider, model: agent.model },
    });

    const system = renderTemplate(agent.systemPromptTemplate, input);
    const user = renderTemplate(agent.userPromptTemplate, input);

    let response;
    try {
      response = await provider.complete({
        model: agent.model,
        system,
        user,
        maxTokens: agent.maxTokens,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return this.fail(context, agent, input, `provider_error:${message}`, 'failed');
    }

    // Enforce the tool allowlist: any tool call outside the allowlist is a
    // security violation and quarantines the output (AGENTS.md §10.1).
    const calledTools = (response.toolCalls ?? []).map((t) => t.tool);
    const forbidden = calledTools.filter((t) => !agent.allowedTools.includes(t));
    if (forbidden.length > 0) {
      return this.fail(
        context,
        agent,
        input,
        `forbidden_tool_call:${forbidden.join(',')}`,
        'quarantined',
        { toolCalls: response.toolCalls },
      );
    }

    // Parse and validate the structured output. Invalid output is quarantined,
    // never returned to the workflow.
    let parsedOutput: unknown;
    try {
      parsedOutput = JSON.parse(response.text);
    } catch {
      return this.fail(
        context,
        agent,
        input,
        'output_not_json',
        'quarantined',
        { tokenUsage: response.tokenUsage },
      );
    }
    const validation = buildZodSchema(agent.outputSchema as JsonSchema).safeParse(
      parsedOutput,
    );
    if (!validation.success) {
      return this.fail(
        context,
        agent,
        input,
        `output_schema_invalid:${validation.error.issues.map((i) => i.code).join(',')}`,
        'quarantined',
        { tokenUsage: response.tokenUsage },
      );
    }

    const output = validation.data as Record<string, unknown>;
    const costEstimateUsd =
      (response.tokenUsage.input + response.tokenUsage.output) * TOKEN_COST_USD;

    if (costEstimateUsd > agent.maxCostUsd) {
      return this.fail(context, agent, input, 'cost_limit_exceeded', 'failed', {
        tokenUsage: response.tokenUsage,
      });
    }

    const agentRun: AgentRun = {
      id: newId('agrun'),
      workspaceId: run.workspaceId,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      agentDefinitionId: agent.id,
      provider: agent.provider,
      model: agent.model,
      input,
      output,
      toolCalls: response.toolCalls ?? [],
      tokenUsage: response.tokenUsage,
      costEstimateUsd,
      status: 'completed',
      error: null,
      startedAt: now,
      completedAt: ctx.clock.now().toISOString(),
    };
    await ctx.store.agentRuns.insert(agentRun);
    await ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'ai_agent',
      actorId: agent.id,
      eventType: 'ai.action.completed',
      entityType: 'AgentRun',
      entityId: agentRun.id,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      after: { status: 'completed', costEstimateUsd },
    });
    return ok({ output });
  }

  /** Records a failed/quarantined AgentRun + audit event and returns an error. */
  private async fail(
    context: ActionExecutionContext,
    agent: AgentDefinition,
    input: Record<string, unknown>,
    error: string,
    status: AgentRunStatus = 'failed',
    extra: Partial<AgentRun> = {},
  ): Promise<Result<never>> {
    const { ctx, run, stepRun } = context;
    const now = ctx.clock.now().toISOString();
    const agentRun: AgentRun = {
      id: newId('agrun'),
      workspaceId: run.workspaceId,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      agentDefinitionId: agent.id,
      provider: agent.provider,
      model: agent.model,
      input,
      output: null,
      toolCalls: [],
      tokenUsage: null,
      costEstimateUsd: null,
      status,
      error,
      startedAt: now,
      completedAt: now,
      ...extra,
    };
    await ctx.store.agentRuns.insert(agentRun);
    await ctx.audit.record({
      workspaceId: run.workspaceId,
      actorType: 'ai_agent',
      actorId: agent.id,
      eventType: status === 'quarantined' ? 'ai.action.quarantined' : 'ai.action.failed',
      entityType: 'AgentRun',
      entityId: agentRun.id,
      workflowRunId: run.id,
      stepRunId: stepRun.id,
      metadata: { error },
    });
    return err(error);
  }
}

function hasProperties(schema: Record<string, unknown>): boolean {
  return (
    typeof schema === 'object' &&
    schema !== null &&
    'properties' in schema &&
    Object.keys((schema as { properties?: object }).properties ?? {}).length > 0
  );
}
