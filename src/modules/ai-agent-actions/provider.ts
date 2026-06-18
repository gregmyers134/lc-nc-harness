/**
 * LLM provider abstraction. The workflow runtime only ever talks to this
 * interface — never a vendor SDK directly — so tests use a deterministic mock
 * and no real external LLM call is ever made (AGENTS.md §9.2, §16).
 */

export interface LLMCompletionRequest {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
}

export interface LLMToolCall {
  tool: string;
  arguments: Record<string, unknown>;
}

export interface LLMCompletionResponse {
  /** The model's textual output; expected to contain the JSON result object. */
  text: string;
  toolCalls?: LLMToolCall[];
  tokenUsage: { input: number; output: number };
}

export interface LLMProvider {
  readonly name: string;
  complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse>;
}

export type MockHandler = (
  request: LLMCompletionRequest,
) => LLMCompletionResponse | Promise<LLMCompletionResponse>;

/**
 * Deterministic in-process provider for tests, demos, and local development.
 * It is driven entirely by an injected handler — it has no network access and
 * cannot be configured with real credentials, which is the safety guarantee.
 */
export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';

  constructor(private readonly handler: MockHandler) {}

  async complete(
    request: LLMCompletionRequest,
  ): Promise<LLMCompletionResponse> {
    return this.handler(request);
  }
}

/** Rough token estimate used to populate AgentRun usage without a tokenizer. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
