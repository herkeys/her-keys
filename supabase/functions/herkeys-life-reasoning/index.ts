import { AuthError, adminClient, requireUser } from '../_shared/supabaseAdmin.ts';
import { json, options } from '../_shared/http.ts';
import { createGeminiProvider } from '../_shared/premium/smartInbox/geminiProvider.ts';
import { createMemoryBudget, handleLifeReasoning, readBounded, spendControlsFrom, type ConsentState } from '../_shared/lifeIntelligence/handler.ts';

// Life Intelligence (EXPERIMENTAL, Phase II). NOT DEPLOYED. Authorized for isolated development only; any deployment, and any
// use with a real household, needs a separate management decision (OD-LI-01, OD-LI-05).
//
// The account is the verified JWT subject. The endpoint is OFF unless LIFE_INTELLIGENCE_MODE=synthetic_evaluation AND the account is
// listed in LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS. Its evaluation key is LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY, never the
// Production GEMINI_API_KEY. Nothing is stored.
//
// Phase III WP8: only bodies whose SHA-256 is in LIFE_INTELLIGENCE_SYNTHETIC_DIGESTS (the registered fictional evaluation set)
// are processed; no spend ceiling + prices (LIFE_INTELLIGENCE_SPEND_CEILING_USD, LIFE_INTELLIGENCE_PRICE_INPUT_PER_MTOK,
// LIFE_INTELLIGENCE_PRICE_OUTPUT_PER_MTOK) means no provider call. The budget below is PER INSTANCE: Supabase may run several
// instances, so the provider-side spending cap on the evaluation key is the aggregate guarantee (see PHASE3_WP8 doc).
const CURRENT_AI_POLICY = 'ai-data-processing-initial-v1';
const env = (name: string) => Deno.env.get(name);
const spend = spendControlsFrom(env('LIFE_INTELLIGENCE_SPEND_CEILING_USD'), env('LIFE_INTELLIGENCE_PRICE_INPUT_PER_MTOK'), env('LIFE_INTELLIGENCE_PRICE_OUTPUT_PER_MTOK'));
const budget = createMemoryBudget({
  maxCallsPerAccountPerDay: Number(env('LIFE_INTELLIGENCE_MAX_REQUESTS_PER_DAY') ?? '80'),
  maxCallsTotalPerDay: Number(env('LIFE_INTELLIGENCE_MAX_REQUESTS_TOTAL_PER_DAY') ?? '80'),
  ceilingUsd: spend?.ceilingUsd ?? 0,
});
const list = (name: string) => new Set((env(name) ?? '').split(',').map((s) => s.trim()).filter(Boolean));

async function consentOf(accountId: string): Promise<ConsentState> {
  const { data, error } = await adminClient()
    .from('account_consents')
    .select('policy_version,granted')
    .eq('account_id', accountId)
    .eq('consent_type', 'ai_processing')
    .order('recorded_at', { ascending: false })
    .limit(1);
  if (error) return 'unreadable';
  return data?.length === 1 && data[0].policy_version === CURRENT_AI_POLICY && data[0].granted === true ? 'granted' : 'not_granted';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return options();
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const user = await requireUser(req);
    const result = await handleLifeReasoning(
      {
        mode: Deno.env.get('LIFE_INTELLIGENCE_MODE') ?? null,
        syntheticAccounts: list('LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS'),
        syntheticDigests: list('LIFE_INTELLIGENCE_SYNTHETIC_DIGESTS'),
        consent: consentOf,
        provider: createGeminiProvider({ apiKey: Deno.env.get('LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY') ?? null, model: Deno.env.get('LIFE_INTELLIGENCE_MODEL') ?? null }),
        budget,
        spend,
        nowMs: () => Date.now(),
        log: (event) => console.info(JSON.stringify(event)),
        newRequestId: () => crypto.randomUUID(),
      },
      user.id,
      (maxBytes) => readBounded(req, maxBytes),
    );
    return json(result.body, result.status);
  } catch (error) {
    if (error instanceof AuthError) return json({ error: 'unauthorized' }, 401);
    console.info(JSON.stringify({ op: 'life_reasoning', outcome: 'error' }));
    return json({ status: 'unavailable', reason: 'error' }, 503);
  }
});
