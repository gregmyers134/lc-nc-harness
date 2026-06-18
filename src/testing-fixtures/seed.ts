import { newId } from '../core/ids.ts';
import type { AppContext } from '../app/context.ts';
import { WorkspaceService } from '../modules/workspaces/workspace-service.ts';
import { ProcessService } from '../modules/process-definitions/process-service.ts';
import { WorkflowRuntime } from '../modules/workflow-runtime/runtime.ts';
import { AgentActionExecutor } from '../modules/ai-agent-actions/executor.ts';
import { createDemoReviewProvider, buildDemoAgentDefinition } from './demo-agent.ts';
import { buildDemoGraph } from './demo-graph.ts';
import type { FormDefinition } from '../domain/model.ts';

export interface DemoSeed {
  workspaceId: string;
  adminUserId: string;
  approverUserId: string;
  formId: string;
  agentDefinitionId: string;
  processDefinitionId: string;
  publishedVersionId: string;
}

/**
 * Seeds the canonical demo (AGENTS.md §16.2):
 *   "Demo: Intake → AI Review → Manager Approval"
 *
 * Provisions a workspace, an intake form, the reviewer agent, and a process
 * definition whose draft graph is the demo workflow — then validates and
 * publishes it so it is immediately runnable.
 */
export async function seedDemoWorkspace(ctx: AppContext): Promise<DemoSeed> {
  const now = ctx.clock.now().toISOString();

  const workspaces = new WorkspaceService(ctx);
  const { workspace, adminUser } = await workspaces.bootstrap({
    workspaceName: 'Demo Workspace',
    adminEmail: 'admin@demo.test',
    adminDisplayName: 'Demo Admin',
  });

  const approver = await ctx.store.users.insert({
    id: newId('user'),
    email: 'manager@demo.test',
    displayName: 'Demo Manager',
    createdAt: now,
  });

  const form: FormDefinition = {
    id: newId('form'),
    workspaceId: workspace.id,
    name: 'Intake Request',
    version: 1,
    fields: [
      { key: 'amount', label: 'Amount (USD)', type: 'number', required: true },
      { key: 'description', label: 'Description', type: 'textarea', required: true },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        required: true,
        options: ['expense', 'purchase', 'contract'],
      },
    ],
    createdAt: now,
  };
  await ctx.store.forms.insert(form);

  const agent = buildDemoAgentDefinition({
    id: newId('agent'),
    workspaceId: workspace.id,
    createdAt: now,
  });
  await ctx.store.agentDefinitions.insert(agent);

  const processes = new ProcessService(ctx);
  const { definition, draft } = await processes.createDefinition({
    workspaceId: workspace.id,
    name: 'Demo: Intake → AI Review → Manager Approval',
    description: 'Canonical end-to-end demo workflow.',
    actor: { userId: adminUser.id },
  });

  await processes.updateDraftGraph(
    draft.id,
    buildDemoGraph({ formDefinitionId: form.id, agentDefinitionId: agent.id }),
    { userId: adminUser.id },
  );
  const published = await processes.publish(draft.id, { userId: adminUser.id });
  if (!published.ok) {
    throw new Error(`demo publish failed: ${published.error}`);
  }

  return {
    workspaceId: workspace.id,
    adminUserId: adminUser.id,
    approverUserId: approver.id,
    formId: form.id,
    agentDefinitionId: agent.id,
    processDefinitionId: definition.id,
    publishedVersionId: published.value.id,
  };
}

/** Builds a runtime wired with the mock AI executor for the demo. */
export function buildDemoRuntime(ctx: AppContext): WorkflowRuntime {
  const aiExecutor = new AgentActionExecutor({ mock: createDemoReviewProvider() });
  return new WorkflowRuntime(ctx, { aiExecutor });
}

export interface DemoRunResult {
  runId: string;
  status: string;
  recommendation: string;
  decision: string;
}

/**
 * Drives the demo workflow to completion: start → submit intake → AI review →
 * the approver makes a decision (here mirroring the AI recommendation) →
 * notification → end. Returns a small summary; the full audit timeline lives in
 * the store for inspection.
 */
export async function runDemoWorkflow(
  ctx: AppContext,
  seed: DemoSeed,
  intake: { amount: number; description: string; category: string },
): Promise<DemoRunResult> {
  const runtime = buildDemoRuntime(ctx);

  const started = await runtime.startRun({
    processDefinitionId: seed.processDefinitionId,
    startedBy: seed.adminUserId,
  });
  if (!started.ok) throw new Error(`startRun failed: ${started.error}`);
  const runId = started.value.id;

  // 1. Submit the intake form.
  const formItem = await openItem(ctx, runId);
  await runtime.completeWorkItem({
    workItemId: formItem.id,
    actor: { userId: seed.adminUserId },
    result: intake,
  });

  // 2. AI review runs automatically; read its recommendation.
  const run = await ctx.store.workflowRuns.require(runId);
  const review = run.variables.review as { recommendation: string } | undefined;
  const recommendation = review?.recommendation ?? 'unknown';

  // 3. The manager approves/rejects (here following the AI recommendation).
  const approvalItem = await openItem(ctx, runId);
  const decision = recommendation === 'approve' ? 'approve' : 'reject';
  const finished = await runtime.completeWorkItem({
    workItemId: approvalItem.id,
    actor: { userId: seed.approverUserId },
    result: { reviewedRecommendation: recommendation },
    decision,
  });
  if (!finished.ok) throw new Error(`approval failed: ${finished.error}`);

  return {
    runId,
    status: finished.value.status,
    recommendation,
    decision,
  };
}

async function openItem(ctx: AppContext, runId: string) {
  const items = await ctx.store.workItems.list(
    (w) => w.workflowRunId === runId && w.status === 'open',
  );
  if (items.length !== 1) {
    throw new Error(`expected one open work item, found ${items.length}`);
  }
  return items[0]!;
}
