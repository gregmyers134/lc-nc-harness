/**
 * RBAC permission catalog and default role definitions (AGENTS.md §10.3).
 * Permissions are coarse capability strings checked by services before any
 * privileged operation. Roles are seeded per workspace from these defaults.
 */

export const PERMISSIONS = {
  PROCESS_EDIT: 'process.edit',
  PROCESS_PUBLISH: 'process.publish',
  PROCESS_VIEW: 'process.view',
  RUN_START: 'run.start',
  RUN_VIEW: 'run.view',
  TASK_COMPLETE: 'task.complete',
  TASK_APPROVE: 'task.approve',
  AI_CONFIG: 'ai.config',
  CONNECTOR_CONFIG: 'connector.config',
  AUDIT_VIEW: 'audit.view',
  AI_OUTPUT_VIEW: 'ai.output.view',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

const ALL: Permission[] = Object.values(PERMISSIONS);

/** Default role → permission mapping seeded into every new workspace. */
export const DEFAULT_ROLES: Record<string, Permission[]> = {
  workspace_admin: ALL,
  process_admin: [
    PERMISSIONS.PROCESS_EDIT,
    PERMISSIONS.PROCESS_PUBLISH,
    PERMISSIONS.PROCESS_VIEW,
    PERMISSIONS.RUN_START,
    PERMISSIONS.RUN_VIEW,
  ],
  process_designer: [PERMISSIONS.PROCESS_EDIT, PERMISSIONS.PROCESS_VIEW],
  process_viewer: [PERMISSIONS.PROCESS_VIEW, PERMISSIONS.RUN_VIEW],
  task_worker: [PERMISSIONS.TASK_COMPLETE, PERMISSIONS.RUN_VIEW],
  approver: [PERMISSIONS.TASK_APPROVE, PERMISSIONS.RUN_VIEW],
  auditor: [
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.RUN_VIEW,
    PERMISSIONS.PROCESS_VIEW,
  ],
  integration_admin: [PERMISSIONS.CONNECTOR_CONFIG],
  ai_admin: [PERMISSIONS.AI_CONFIG, PERMISSIONS.AI_OUTPUT_VIEW],
};

export type DefaultRoleName = keyof typeof DEFAULT_ROLES;
