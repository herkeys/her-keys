# Life Intelligence Phase II · WP1 Baseline certification

December 9, 2026 · `feature/life-intelligence-phase2`, created from the verified Phase I commit.

## Baseline identity

| Item | Value |
|---|---|
| Phase I commit | `5ee6ba3d697b2cfb57fba12001d46ca88c8215ec` (code at `2755c4c`) |
| Phase I branch | `feature/life-intelligence-phase1`, pushed, matches the commit above |
| Annotated tag (pushed) | `life-intelligence-phase1-baseline` → `5ee6ba3` |
| Draft PR | herkeys/her-keys#72, still a draft, merging into `feature/build5-ipad-iphone-duo-adaptive` (not the release line) |
| Phase II branch | `feature/life-intelligence-phase2`, created at `5ee6ba3` |

Phase I stays identifiable on its own: the tag, the branch and PR #72 all point to `5ee6ba3`, and Phase II work happens only on the Phase II branch.

## Validation evidence

| Check | How | Result |
|---|---|---|
| Her Keys V2 Integration Gate | Manual `workflow_dispatch` of the existing workflow at `feature/life-intelligence-phase1` (run 48468663714). No workflow file changed; PR not retargeted | **success**, job `v2-repository-validation` all steps passed, head `5ee6ba3` |
| Full regression, clean checkout | Fresh single-branch clone from origin, `npm ci`, `tsc --noEmit`, `node --test "tests/**/*.test.mjs"` (Node 24.14.0, npm 11.9.0) | **5,825 / 5,825 pass**, 0 fail, 0 cancelled; type-check clean |
| Semantic-boundary scan | Included in the full suite above | Pass (no findings in a clean checkout) |
| Subscription regression tests | Included in the full suite above, unchanged | Pass |

No genuine failures were found, so no repair was needed and no assertion was changed.

The two boundary-scan failures seen during Phase I (5,823 / 5,825) were from before this lane was registered. The one local finding that remained (G) only fires in the shared developer checkout, where the Build 5 branch exists as a local sibling. Neither appears in a clean checkout.

## Limitations

- The gate and the regression suite validate source only. There's no device, EAS or store evidence, and none was authorized.
- The clean-checkout run was local (Windows, Node 24). The gate run is the CI evidence.

## Management decision register (OD-LI-01..06)

The Phase II authorization says these six decisions were addressed in a preceding authorization. That text wasn't available when this record was written, so the register in `LIFE_INTELLIGENCE_ROADMAP.md` still shows them as open. It will be updated word for word, with every condition preserved, once the decision text is supplied. Work that depends on a specific decision (new capacity and meal fields, consent scope, candidate patterns, live evaluation key, Today presentation, the capacity approval boundary) won't start until then.
