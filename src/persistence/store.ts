import { InMemoryCollection, type Repository } from './collection.ts';
import type {
  AgentDefinition,
  AgentRun,
  AuditEvent,
  FormDefinition,
  ProcessDefinition,
  ProcessVersion,
  Role,
  StepRun,
  User,
  WorkflowRun,
  WorkItem,
  Workspace,
  WorkspaceMembership,
} from '../domain/model.ts';

/**
 * The Store is the single composition point for persistence. Services receive a
 * Store and never construct collections themselves, so the entire backend can be
 * swapped (e.g. Postgres/Prisma) by providing a different Store implementation
 * behind these `Repository` interfaces.
 */
export interface Store {
  workspaces: Repository<Workspace>;
  users: Repository<User>;
  roles: Repository<Role>;
  memberships: Repository<WorkspaceMembership>;
  forms: Repository<FormDefinition>;
  processDefinitions: Repository<ProcessDefinition>;
  processVersions: Repository<ProcessVersion>;
  workflowRuns: Repository<WorkflowRun>;
  stepRuns: Repository<StepRun>;
  workItems: Repository<WorkItem>;
  agentDefinitions: Repository<AgentDefinition>;
  agentRuns: Repository<AgentRun>;
  auditEvents: Repository<AuditEvent>;
}

/** Builds a fresh in-memory Store. Each call is fully isolated — ideal for tests. */
export function createInMemoryStore(): Store {
  return {
    workspaces: new InMemoryCollection<Workspace>('workspaces'),
    users: new InMemoryCollection<User>('users'),
    roles: new InMemoryCollection<Role>('roles'),
    memberships: new InMemoryCollection<WorkspaceMembership>('memberships'),
    forms: new InMemoryCollection<FormDefinition>('forms'),
    processDefinitions: new InMemoryCollection<ProcessDefinition>(
      'processDefinitions',
    ),
    processVersions: new InMemoryCollection<ProcessVersion>('processVersions'),
    workflowRuns: new InMemoryCollection<WorkflowRun>('workflowRuns'),
    stepRuns: new InMemoryCollection<StepRun>('stepRuns'),
    workItems: new InMemoryCollection<WorkItem>('workItems'),
    agentDefinitions: new InMemoryCollection<AgentDefinition>(
      'agentDefinitions',
    ),
    agentRuns: new InMemoryCollection<AgentRun>('agentRuns'),
    auditEvents: new InMemoryCollection<AuditEvent>('auditEvents'),
  };
}
