import { GRAPH_SCHEMA_VERSION } from '../domain/graph.ts';
import type { ProcessGraph } from '../domain/graph.ts';

/**
 * The canonical demo workflow graph (AGENTS.md §1):
 *
 *   Start → Intake Form → AI Agent Review → Manager Approval
 *         → [decision] → Notification → End (approved)
 *                      → End (not approved)
 *
 * It exercises every MVP node category — a form task, an AI agent action, a
 * human approval task, a condition branch, a notification, and multiple ends —
 * so the runtime and validator share one realistic fixture.
 */
export function buildDemoGraph(params: {
  formDefinitionId: string;
  agentDefinitionId: string;
}): ProcessGraph {
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    nodes: [
      { id: 'start', type: 'start', name: 'Start', config: {} },
      {
        id: 'intake',
        type: 'form_task',
        name: 'Intake Form',
        config: {
          formDefinitionId: params.formDefinitionId,
          assignToRoleName: 'task_worker',
          outputKey: 'intake',
        },
      },
      {
        id: 'ai_review',
        type: 'ai_agent_action',
        name: 'AI Agent Review',
        config: {
          agentDefinitionId: params.agentDefinitionId,
          failurePolicy: 'fail_run',
          inputMapping: { request: 'intake' },
          outputKey: 'review',
        },
      },
      {
        id: 'approval',
        type: 'approval_task',
        name: 'Manager Approval',
        config: {
          assignToRoleName: 'approver',
          outputKey: 'approval',
          showRecommendationFrom: 'review',
        },
      },
      { id: 'decision', type: 'condition', name: 'Approved?', config: {} },
      {
        id: 'notify',
        type: 'notification',
        name: 'Notify Requester',
        config: {
          channel: 'email',
          message: 'Your request has been approved.',
        },
      },
      { id: 'end_approved', type: 'end', name: 'End (Approved)', config: {} },
      { id: 'end_other', type: 'end', name: 'End (Not Approved)', config: {} },
    ],
    edges: [
      { id: 'e_start_intake', source: 'start', target: 'intake' },
      { id: 'e_intake_ai', source: 'intake', target: 'ai_review' },
      { id: 'e_ai_approval', source: 'ai_review', target: 'approval' },
      { id: 'e_approval_decision', source: 'approval', target: 'decision' },
      {
        id: 'e_decision_notify',
        source: 'decision',
        target: 'notify',
        condition: {
          field: 'approval.decision',
          operator: 'equals',
          value: 'approve',
        },
      },
      {
        id: 'e_decision_end',
        source: 'decision',
        target: 'end_other',
        isDefault: true,
      },
      { id: 'e_notify_end', source: 'notify', target: 'end_approved' },
    ],
  };
}
