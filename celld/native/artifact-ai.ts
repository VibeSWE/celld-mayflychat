// window.claude.complete for artifacts, forwarded to an operator-run AI proxy.
// Disabled unless ARTIFACT_AI_PROXY_URL is set. The proxy decides which model
// answers and holds any provider keys; Mayfly only sends the prompt and which
// wiki/artifact asked, with an optional static bearer token.
import { HTTPError } from './protocol';

export interface ArtifactAIEnv {
  ARTIFACT_AI_PROXY_URL?: string;
  ARTIFACT_AI_PROXY_TOKEN?: string;
}
export const artifactAILimits = { perWindow: 60, windowMS: 600000, concurrent: 4, timeoutMS: 120000, completionBytes: 1048576 };

export function artifactAISettings(env: ArtifactAIEnv): { url: string; token: string } | null {
  const raw = (env.ARTIFACT_AI_PROXY_URL ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { throw new HTTPError(503, 'ARTIFACT_AI_PROXY_URL must be an absolute URL', 'configuration_error'); }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new HTTPError(503, 'ARTIFACT_AI_PROXY_URL must use https (http only for localhost)', 'configuration_error');
  if (url.username || url.password) throw new HTTPError(503, 'ARTIFACT_AI_PROXY_URL must not contain credentials; use ARTIFACT_AI_PROXY_TOKEN', 'configuration_error');
  return { url: url.href, token: (env.ARTIFACT_AI_PROXY_TOKEN ?? '').trim() };
}

/** One instance per wiki Durable Object: rate limits are per wiki. */
export class ArtifactAI {
  private calls: number[] = [];
  private active = 0;
  constructor(private env: ArtifactAIEnv, private wikiID: () => string, private request: typeof fetch = fetch) {}
  async complete(input: { prompt: string; artifact: { id: string; title: string; version: number } }): Promise<string> {
    const settings = artifactAISettings(this.env);
    if (!settings) throw new HTTPError(501, 'AI completions are not enabled on this server', 'ai_unavailable');
    const at = Date.now();
    this.calls = this.calls.filter(t => at - t < artifactAILimits.windowMS);
    if (this.calls.length >= artifactAILimits.perWindow || this.active >= artifactAILimits.concurrent) throw new HTTPError(429, 'AI completion rate limit reached for this wiki; retry later', 'ai_rate_limited');
    this.calls.push(at); this.active++;
    try {
      let response: Response;
      try {
        response = await this.request(settings.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(artifactAILimits.timeoutMS),
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(settings.token ? { Authorization: 'Bearer ' + settings.token } : {}) },
          body: JSON.stringify({ prompt: input.prompt, wiki_id: this.wikiID(), artifact: input.artifact }) });
      } catch { throw new HTTPError(502, 'The AI proxy could not be reached', 'ai_upstream_error'); }
      const raw = await response.text();
      if (raw.length > artifactAILimits.completionBytes * 2) throw new HTTPError(502, 'The AI proxy response is too large', 'ai_upstream_error');
      if (!response.ok) throw new HTTPError(502, `The AI proxy returned HTTP ${response.status}`, 'ai_upstream_error');
      let body: unknown;
      try { body = JSON.parse(raw); } catch { throw new HTTPError(502, 'The AI proxy returned invalid JSON', 'ai_upstream_error'); }
      const completion = (body as { completion?: unknown })?.completion;
      if (typeof completion !== 'string' || new TextEncoder().encode(completion).length > artifactAILimits.completionBytes) throw new HTTPError(502, 'The AI proxy response must be {"completion": string} of at most 1 MiB', 'ai_upstream_error');
      return completion;
    } finally { this.active--; }
  }
}
