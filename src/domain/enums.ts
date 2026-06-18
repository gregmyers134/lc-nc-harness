/**
 * Canonical enum values for the domain model. Centralized so schemas, runtime,
 * and audit logic share one source of truth. See docs/DOMAIN_MODEL.md §3.
 */

/** Lifecycle of a ProcessVersion. Published versions are immutable. */
export const PROCESS_VERSION_STATUSES = [
  'draft',
  'validated',
  'published',
  'archived',
] as const;
export type ProcessVersionStatus = (typeof PROCESS_VERSION_STATUSES)[number];

/** Lifecycle of a ProcessDefinition container. */
export const PROCESS_DEFINITION_STATUSES = [
  'draft',
  'published',
  'deprecated',
  'archived',
] as const;
export type ProcessDefinitionStatus =
  (typeof PROCESS_DEFINITION_STATUSES)[number];

/** Workflow node types supported by the MVP runtime (AGENTS.md §8.1). */
export const NODE_TYPES = [
  'start',
  'end',
  'form_task',
  'human_task',
  'approval_task',
  'ai_agent_action',
  'condition',
  'notification',
  'webhook_action',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Node types that pause the run until an external event (task completion). */
export const WAITING_NODE_TYPES: readonly NodeType[] = [
  'form_task',
  'human_task',
  'approval_task',
];

export const WORKFLOW_RUN_STATUSES = [
  'pending',
  'running',
  'waiting',
  'completed',
  'failed',
  'canceled',
] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const STEP_RUN_STATUSES = [
  'pending',
  'running',
  'waiting',
  'completed',
  'failed',
  'skipped',
] as const;
export type StepRunStatus = (typeof STEP_RUN_STATUSES)[number];

export const WORK_ITEM_STATUSES = [
  'open',
  'claimed',
  'completed',
  'canceled',
] as const;
export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number];

export const AGENT_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'quarantined',
] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

/** Approval decisions a human can record on an approval_task. */
export const APPROVAL_DECISIONS = [
  'approve',
  'reject',
  'request_changes',
] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Condition operators for the safe expression format (AGENTS.md §11.3). */
export const CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'greater_than',
  'greater_than_or_equal',
  'less_than',
  'less_than_or_equal',
  'contains',
  'is_empty',
  'is_not_empty',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/** Who or what caused an audited event. */
export const ACTOR_TYPES = ['user', 'system', 'ai_agent', 'connector'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];
