# Life Intelligence tests

Synthetic data only. Every household, child, helper, address, amount and document number in `scenarios.mjs` is invented. Never add a real account, a real conversation, an exported state file or a production identifier here.

- `scenarios.mjs`: fictional households built through the real domain functions, with the findings, unknowns and privacy sentinels each scenario expects.
- `providers.mjs`: mock models (faithful and adversarial). No network.
- `lifeIntelligence.test.mjs`: the suite.
- `evaluate.mjs`: the offline evaluation (`npm run eval:life-intelligence`, add `-- --write` to refresh `docs/life-intelligence/evidence/`).

A live-model evaluation is a separate, owner-approved step (OD-LI-04) with a non-production key, against these fictional households only.
