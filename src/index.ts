import { createAppContext } from './app/context.ts';

/**
 * Local boot entry point. For the MVP there is no HTTP server yet; booting
 * proves the composition root wires together and reports a healthy context.
 * Run with `npm start` (or `npm run dev` for watch mode).
 */
async function main(): Promise<void> {
  const ctx = createAppContext();
  const workspaceCount = (await ctx.store.workspaces.list()).length;

  console.log('[bpm-ai-platform] booted');
  console.log(`[bpm-ai-platform] provider: ${process.env.LLM_PROVIDER ?? 'mock'}`);
  console.log(`[bpm-ai-platform] workspaces in store: ${workspaceCount}`);
  console.log('[bpm-ai-platform] ready. Run `npm run seed` to load the demo workflow.');
}

main().catch((error: unknown) => {
  console.error('[bpm-ai-platform] fatal boot error:', error);
  process.exitCode = 1;
});
