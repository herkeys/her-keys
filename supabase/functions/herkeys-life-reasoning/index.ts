import { AuthError, adminClient, requireUser } from '../_shared/supabaseAdmin.ts';
import { json, options } from '../_shared/http.ts';
import { createGeminiProvider } from '../_shared/premium/smartInbox/geminiProvider.ts';
import { handleLifeReasoning, type ConsentState } from '../_shared/lifeIntelligence/handler.ts';

// Life Intelligence (EXPERIMENTAL, Phase II). NOT DEPLOYED. Authorized for isolated development only; any deployment, and any
// use with a real household, needs a separate management decision (OD-LI-01, OD-LI-05).
//
// The account is the verified JWT subject. The endpoint is OFF unless LIFE_INTELLIGENCE_MODE=synthetic_evaluation AND the account is
// listed in LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS. Its evaluation key is LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY, never the
// Production GEMINI_API_KEY. Nothing is stored; the per-day ceiling is in memory per instance (an evaluation guard, not billing).
const CURRENT_AI_POLICY = 'ai-data-processing-initial-v1';
const calls = new Map<string, number>();
const dayKey = (accountId: string) => `${new Date().toISOString().slice(0, 10)}:${accountId}`;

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
        syntheticAccounts: new Set((Deno.env.get('LIFE_INTELLIGENCE_SYNTHETIC_ACCOUNT_IDS') ?? '').split(',').map((s) => s.trim()).filter(Boolean)),
        consent: consentOf,
        provider: createGeminiProvider({ apiKey: Deno.env.get('LIFE_INTELLIGENCE_EVAL_GEMINI_API_KEY') ?? null, model: Deno.env.get('LIFE_INTELLIGENCE_MODEL') ?? null }),
        budget: {
          count: async (id) => calls.get(dayKey(id)) ?? 0,
          record: async (id) => void calls.set(dayKey(id), (calls.get(dayKey(id)) ?? 0) + 1),
          maxPerDay: Number(Deno.env.get('LIFE_INTELLIGENCE_MAX_REQUESTS_PER_DAY') ?? '200'),
        },
        nowMs: () => Date.now(),
        log: (event) => console.info(JSON.stringify(event)),
        newRequestId: () => crypto.randomUUID(),
      },
      user.id,
      () => req.text(),
    );
    return json(result.body, result.status);
  } catch (error) {
    if (error instanceof AuthError) return json({ error: 'unauthorized' }, 401);
    console.info(JSON.stringify({ op: 'life_reasoning', outcome: 'error' }));
    return json({ status: 'unavailable', reason: 'error' }, 503);
  }
});
