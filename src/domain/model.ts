import type { Entity } from '../persistence/collection.ts';
import type { ProcessGraph } from './graph.ts';
import type {
  ActorType,
  AgentRunStatus,
  ApprovalDecision,
  ProcessDefinitionStatus,
  ProcessVersionStatus,
  StepRunStatus,
  WorkflowRunStatus,
  WorkItemStatus,
} from './enums.ts';

/**
 * Persisted domain entities. These are the storage-shaped records the MVP
 * services read and write. They intentionally mirror docs/DOMAIN_MODEL.md but
 * are trimmed to what the MVP runtime actually uses. Every business entity is
 * scoped by `workspaceId` for tenant isolation.
 */

export interface Workspace extends Entity {
  name: string;
  createdAt: string;
}

export interface User extends Entity {
  email: string;
  displayName: string;
  createdAt: string;
}

export interface Role extends Entity {
  workspaceId: string;
  name: string;
  permissions: string[];
}

export interface WorkspaceMembership extends Entity {
  workspaceId: string;
  userId: string;
  roleId: string;
}

export interface FormField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'textarea';
  required: boolean;
  options?: string[];
  defaultValue?: unknown;
}

export interface FormDefinition extends Entity {
  workspaceId: string;
  name: string;
  version: number;
  fields: FormField[];
  createdAt: string;
}

export interface ProcessDefinition extends Entity {
  workspaceId: string;
  name: string;
  description: string;
  status: ProcessDefinitionStatus;
  currentDraftVersionId: string | null;
  latestPublishedVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ValidationIssue {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface ProcessVersion extends Entity {
  workspaceId: string;
  processDefinitionId: string;
  versionNumber: number;
  status: ProcessVersionStatus;
  graph: ProcessGraph;
  variablesSchema: Record<string, unknown>;
  validationResult: ValidationResult | null;
  /** Frozen, content-addressed hash stamped at publish time. */
  immutableHash: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowRun extends Entity {
  workspaceId: string;
  processDefinitionId: string;
  processVersionId: string;
  status: WorkflowRunStatus;
  startedBy: string;
  variables: Record<string, unknown>;
  /** Nodes the run is currently sitting on (waiting tasks, or the frontier). */
  currentNodeIds: string[];
  startedAt: string;
  completedAt: string | null;
  error: string | null;
}

export interface StepRun extends Entity {
  workflowRunId: string;
  workspaceId: string;
  nodeId: string;
  nodeType: string;
  status: StepRunStatus;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error: string | null;
  attempt: number;
  startedAt: string;
  completedAt: string | null;
}

export interface WorkItem extends Entity {
  workspaceId: string;
  workflowRunId: string;
  stepRunId: string;
  nodeId: string;
  nodeType: string;
  title: string;
  status: WorkItemStatus;
  assignedToUserId: string | null;
  assignedToRoleId: string | null;
  formDefinitionId: string | null;
  /** For approval tasks: the AI recommendation shown to the approver. */
  context: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  decision: ApprovalDecision | null;
  completedBy: string | null;
  dueAt: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AgentDefinition extends Entity {
  workspaceId: string;
  name: string;
  description: string;
  provider: string;
  model: string;
  systemPromptTemplate: string;
  userPromptTemplate: string;
  /** JSON-Schema-ish object validated via buildOutputSchema at runtime. */
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  allowedTools: string[];
  maxTokens: number;
  maxCostUsd: number;
  timeoutSeconds: number;
  /** 'recommend_only' means a human must approve material decisions. */
  humanReviewPolicy: 'recommend_only' | 'auto_with_confidence';
  retryPolicy: { maxAttempts: number };
  createdAt: string;
}

export interface AgentRun extends Entity {
  workspaceId: string;
  workflowRunId: string;
  stepRunId: string;
  agentDefinitionId: string;
  provider: string;
  model: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  toolCalls: unknown[];
  tokenUsage: { input: number; output: number } | null;
  costEstimateUsd: number | null;
  status: AgentRunStatus;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface AuditEvent extends Entity {
  workspaceId: string;
  actorType: ActorType;
  actorId: string | null;
  eventType: string;
  entityType: string;
  entityId: string;
  workflowRunId: string | null;
  stepRunId: string | null;
  before: unknown;
  after: unknown;
  metadata: Record<string, unknown>;
  createdAt: string;
}
