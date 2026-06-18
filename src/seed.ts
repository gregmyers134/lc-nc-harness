import { createAppContext } from './app/context.ts';
import {
  runDemoWorkflow,
  seedDemoWorkspace,
} from './testing-fixtures/seed.ts';

/**
 * `npm run seed` — provisions the demo workspace, publishes the demo workflow,
 * runs it end-to-end with the mock AI provider, and prints the audit timeline.
 * This is the runnable proof of the platform's golden path (AGENTS.md §1).
 */
async function main(): Promise<void> {
  const ctx = createAppContext();

  console.log('Seeding demo workspace…');
  const seed = await seedDemoWorkspace(ctx);
  console.log(`  workspace:        ${seed.workspaceId}`);
  console.log(`  process:          ${seed.processDefinitionId}`);
  console.log(`  published version:${seed.publishedVersionId}\n`);

  console.log('Running demo workflow (intake amount = 50000)…');
  const result = await runDemoWorkflow(ctx, seed, {
    amount: 50000,
    description: 'New vendor contract for cloud infrastructure.',
    category: 'contract',
  });
  console.log(`  run:            ${result.runId}`);
  console.log(`  AI recommended: ${result.recommendation}`);
  console.log(`  human decision: ${result.decision}`);
  console.log(`  final status:   ${result.status}\n`);

  console.log('Audit timeline:');
  const timeline = await ctx.audit.timelineForRun(result.runId);
  for (const event of timeline) {
    const actor = `${event.actorType}${event.actorId ? `:${event.actorId}` : ''}`;
    console.log(`  ${event.createdAt}  ${event.eventType.padEnd(22)} (${actor})`);
  }
}

main().catch((error: unknown) => {
  console.error('[seed] failed:', error);
  process.exitCode = 1;
});
