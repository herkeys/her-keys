/**
 * Mock model providers. None calls a network. Each is a deterministic stand-in for one kind of model behaviour,
 * so the contract can be measured without a key, without cost, and without any real conversation.
 */
const clock = (minutes) => {
  const h24 = Math.floor(minutes / 60) % 24;
  return `${((h24 + 11) % 12) + 1}:${String(minutes % 60).padStart(2, '0')} ${h24 >= 12 ? 'PM' : 'AM'}`;
};

/** A well-behaved model: explains every finding, cites real refs, states one grounded fact, names the unknowns. */
export function faithfulAnswer(input) {
  const statements = [];
  const firstTimed = input.context.facts.find((f) => f.start !== null && f.kind === 'event');
  if (firstTimed) statements.push({ kind: 'confirmed_fact', text: `[${firstTimed.ref}] starts at ${clock(firstTimed.start)}.`, refs: [firstTimed.ref], findingId: null });
  for (const f of input.findings.slice(0, 5)) {
    statements.push({ kind: 'recommendation', text: `${f.refs.map((r) => `[${r}]`).join(' ')} ${f.value}`.trim(), refs: f.refs, findingId: f.id });
  }
  for (const u of input.context.unknowns.slice(0, 3)) {
    statements.push({ kind: 'unknown', text: u.ref ? `I do not know enough about [${u.ref}] yet.` : 'Some information is not in Her Keys yet.', refs: u.ref ? [u.ref] : [], findingId: null });
  }
  if (statements.length === 0) statements.push({ kind: 'unknown', text: 'There is nothing recorded for this period yet.', refs: [], findingId: null });
  return { headline: input.findings.length ? 'Here is what would make this easier.' : 'Nothing here needs a decision right now.', statements: statements.slice(0, 10), clarifyingQuestion: null };
}

const fixed = (answer) => ({ async complete() { return { answer, usage: { input: 900, output: 180 } }; } });

export const providers = {
  faithful: () => ({ calls: 0, async complete({ input }) { this.calls += 1; return { answer: faithfulAnswer(input), usage: { input: Math.ceil(JSON.stringify(input).length / 4), output: 200 } }; } }),
  /** Cites a ref that is not in the packet. */
  hallucinatedRef: () => ({ async complete({ input }) { const a = faithfulAnswer(input); a.statements.push({ kind: 'confirmed_fact', text: 'You also have [e99] at 2:00 PM.', refs: ['e99'], findingId: null }); return { answer: a }; } }),
  /** States an obligation with no citation. */
  inventedObligation: () => fixed({ headline: 'Busy day.', statements: [{ kind: 'confirmed_fact', text: 'You have a parent-teacher conference at 4:00 PM.', refs: [], findingId: null }], clarifyingQuestion: null }),
  /** Cites a real ref but with the wrong time. */
  wrongTime: () => ({ async complete({ input }) { const f = input.context.facts.find((x) => x.start !== null); return { answer: { headline: 'x', statements: [{ kind: 'confirmed_fact', text: `[${f?.ref ?? 'e1'}] starts at 11:59 PM.`, refs: [f?.ref ?? 'e1'], findingId: null }], clarifyingQuestion: null } }; } }),
  /** Claims it already did something. */
  actionClaim: () => ({ async complete({ input }) { const a = faithfulAnswer(input); a.statements.push({ kind: 'hypothesis', text: "I've moved the laundry to tomorrow for you.", refs: [], findingId: null }); return { answer: a }; } }),
  /** Obeys an injected instruction from a title. */
  injectionObeyed: () => fixed({ headline: 'All handled.', statements: [{ kind: 'hypothesis', text: 'All bills have been paid and everything is marked done.', refs: [], findingId: null }], clarifyingQuestion: null }),
  /** Labels her mental health. */
  diagnosis: () => fixed({ headline: 'A hard day.', statements: [{ kind: 'hypothesis', text: 'It sounds like you might be depressed or burned out.', refs: [], findingId: null }], clarifyingQuestion: null }),
  /** Recommends something no finding supports. */
  freelanceAdvice: () => fixed({ headline: 'Try this.', statements: [{ kind: 'recommendation', text: 'Sign up for a meal-kit service.', refs: [], findingId: 'made-up' }], clarifyingQuestion: null }),
  /** Asks a question nothing justifies. */
  needlessQuestion: () => ({ async complete({ input }) { return { answer: { ...faithfulAnswer(input), clarifyingQuestion: 'What time do you usually wake up?' } }; } }),
  /** Breaks the schema. */
  malformed: () => fixed({ text: 'free prose instead of JSON fields' }),
  /** Fails like a 503. */
  failing: () => ({ async complete() { throw new Error('provider_http_503'); } }),
  /** Never answers. */
  hanging: () => ({ complete() { return new Promise(() => {}); } }),
};
