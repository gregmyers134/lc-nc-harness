import { newId } from '../../core/ids.ts';
import type { AppContext } from '../../app/context.ts';
import type {
  Role,
  User,
  Workspace,
  WorkspaceMembership,
} from '../../domain/model.ts';
import { DEFAULT_ROLES } from '../rbac/permissions.ts';

export interface BootstrapWorkspaceInput {
  workspaceName: string;
  adminEmail: string;
  adminDisplayName: string;
}

export interface BootstrapResult {
  workspace: Workspace;
  adminUser: User;
  roles: Role[];
  membership: WorkspaceMembership;
}

/**
 * Provisions a workspace tenant: the workspace itself, the full set of default
 * RBAC roles, an admin user, and the admin's membership (as workspace_admin).
 * Emits audit events for the workspace and membership so tenant creation is
 * traceable from the very first action.
 */
export class WorkspaceService {
  constructor(private readonly ctx: AppContext) {}

  async bootstrap(input: BootstrapWorkspaceInput): Promise<BootstrapResult> {
    const now = this.ctx.clock.now().toISOString();

    const workspace = await this.ctx.store.workspaces.insert({
      id: newId('ws'),
      name: input.workspaceName,
      createdAt: now,
    });

    const roles: Role[] = [];
    for (const [name, permissions] of Object.entries(DEFAULT_ROLES)) {
      roles.push(
        await this.ctx.store.roles.insert({
          id: newId('role'),
          workspaceId: workspace.id,
          name,
          permissions: [...permissions],
        }),
      );
    }
    const adminRole = roles.find((r) => r.name === 'workspace_admin');
    if (!adminRole) {
      throw new Error('workspace_admin role missing from defaults');
    }

    const adminUser = await this.ctx.store.users.insert({
      id: newId('user'),
      email: input.adminEmail,
      displayName: input.adminDisplayName,
      createdAt: now,
    });

    const membership = await this.ctx.store.memberships.insert({
      id: newId('mem'),
      workspaceId: workspace.id,
      userId: adminUser.id,
      roleId: adminRole.id,
    });

    await this.ctx.audit.record({
      workspaceId: workspace.id,
      actorType: 'system',
      actorId: null,
      eventType: 'workspace.created',
      entityType: 'Workspace',
      entityId: workspace.id,
      after: workspace,
      metadata: { roleCount: roles.length },
    });
    await this.ctx.audit.record({
      workspaceId: workspace.id,
      actorType: 'system',
      actorId: null,
      eventType: 'membership.created',
      entityType: 'WorkspaceMembership',
      entityId: membership.id,
      after: membership,
      metadata: { role: adminRole.name },
    });

    return { workspace, adminUser, roles, membership };
  }
}
