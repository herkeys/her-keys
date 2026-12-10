import type { TransitionContext } from '../context';
import { captureNeedsMeItem } from '../needsMe';
import { approveDropTask, approveShortenTask } from '../recommendationActions';
import { delegate } from '../responsibility';
import type { AppState } from '../state';
import type { Proposal } from './types';

/**
 * APPLYING A PROPOSAL — only through the EXISTING mutation boundaries, only with her approval.
 *
 * The approval object is a value she produced by acting (a tap), never a default and never a model output. Each
 * boundary re-validates against live state, so a proposal that no longer holds is refused there, and this reports the
 * refusal truthfully instead of pretending. Nothing here can execute a financial, medical, legal or external action:
 * the only kinds are "let a flexible task go", "shorten it", "ask an existing person", and "write it down".
 */
export interface Approval {
  approvedBy: 'user';
  /** For ask_for_help: the person SHE chose. Her Keys never picks the helper. */
  helperPersonId?: string;
}

export type ApplyOutcome =
  | { status: 'applied'; state: AppState }
  | { status: 'already_exists'; state: AppState; existing: { kind: 'task' | 'needsMe'; id: string } }
  | { status: 'refused_by_boundary'; state: AppState }
  | { status: 'needs_her_decision'; state: AppState }
  | { status: 'not_approved'; state: AppState };

export function applyApprovedProposal(state: AppState, ctx: TransitionContext, proposal: Proposal, approval: Approval | null): ApplyOutcome {
  if (approval === null || approval.approvedBy !== 'user') return { status: 'not_approved', state };
  const changed = (next: AppState): ApplyOutcome => (next === state ? { status: 'refused_by_boundary', state } : { status: 'applied', state: next });

  switch (proposal.kind) {
    case 'drop_task':
      return proposal.target?.kind === 'task' ? changed(approveDropTask(state, ctx, proposal.target.id)) : { status: 'refused_by_boundary', state };
    case 'shorten_task':
      return proposal.target?.kind === 'task' ? changed(approveShortenTask(state, ctx, proposal.target.id)) : { status: 'refused_by_boundary', state };
    case 'ask_for_help': {
      const target = proposal.target;
      if (!target || (target.kind !== 'task' && target.kind !== 'event' && target.kind !== 'meal')) return { status: 'refused_by_boundary', state };
      if (!approval.helperPersonId) return { status: 'needs_her_decision', state };
      return changed(delegate(state, ctx, { about: { kind: target.kind, id: target.id }, to: { kind: 'person', id: approval.helperPersonId } }));
    }
    case 'capture_needs_me': {
      if (proposal.existingMatch) return { status: 'already_exists', state, existing: proposal.existingMatch };
      if (!proposal.newTitle) return { status: 'refused_by_boundary', state };
      return changed(captureNeedsMeItem(state, ctx, { title: proposal.newTitle }));
    }
    case 'decide_yourself':
      return { status: 'needs_her_decision', state };
  }
}
