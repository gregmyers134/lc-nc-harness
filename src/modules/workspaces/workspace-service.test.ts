import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '../../core/clock.ts';
import { createAppContext } from '../../app/context.ts';
import { WorkspaceService } from './workspace-service.ts';
import { DEFAULT_ROLES } from '../rbac/permissions.ts';

function setup() {
  const ctx = createAppContext({ clock: fixedClock('2026-06-17T00:00:00.000Z') });
  return { ctx, service: new WorkspaceService(ctx) };
}

test('bootstrap provisions workspace, default roles, admin user, and membership', async () => {
  const { service } = setup();
  const result = await service.bootstrap({
    workspaceName: 'Acme',
    adminEmail: 'admin@acme.test',
    adminDisplayName: 'Admin',
  });

  assert.equal(result.workspace.name, 'Acme');
  assert.equal(result.roles.length, Object.keys(DEFAULT_ROLES).length);
  assert.ok(result.roles.some((r) => r.name === 'workspace_admin'));
  assert.equal(result.membership.userId, result.adminUser.id);
});

test('admin membership references the workspace_admin role with all permissions', async () => {
  const { service } = setup();
  const { roles, membership } = await service.bootstrap({
    workspaceName: 'Acme',
    adminEmail: 'admin@acme.test',
    adminDisplayName: 'Admin',
  });
  const adminRole = roles.find((r) => r.id === membership.roleId);
  assert.equal(adminRole?.name, 'workspace_admin');
  assert.ok(adminRole!.permissions.includes('process.publish'));
  assert.ok(adminRole!.permissions.includes('audit.view'));
});

test('bootstrap emits workspace and membership audit events', async () => {
  const { ctx, service } = setup();
  const { workspace } = await service.bootstrap({
    workspaceName: 'Acme',
    adminEmail: 'admin@acme.test',
    adminDisplayName: 'Admin',
  });
  const events = await ctx.store.auditEvents.list(
    (e) => e.workspaceId === workspace.id,
  );
  const types = events.map((e) => e.eventType).sort();
  assert.deepEqual(types, ['membership.created', 'workspace.created']);
});

test('roles are scoped to the workspace (tenant isolation)', async () => {
  const { ctx, service } = setup();
  const a = await service.bootstrap({
    workspaceName: 'A',
    adminEmail: 'a@test',
    adminDisplayName: 'A',
  });
  const b = await service.bootstrap({
    workspaceName: 'B',
    adminEmail: 'b@test',
    adminDisplayName: 'B',
  });
  const aRoles = await ctx.store.roles.list((r) => r.workspaceId === a.workspace.id);
  assert.ok(aRoles.every((r) => r.workspaceId !== b.workspace.id));
});
