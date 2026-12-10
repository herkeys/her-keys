import type { DataMode } from './dataMode';

/**
 * Life Intelligence (EXPERIMENTAL, Phase II). OFF by default.
 *
 * It is on only when EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE is exactly "1" AND the app holds the FICTIONAL demo household.
 * A build that holds a real person's household ("empty" data mode) can never show it, whatever the variable says: public
 * activation is not authorized (OD-LI-05) and no real household may pass through the experimental pipeline.
 */
export function lifeIntelligenceEnabled(mode: DataMode, configured: string | undefined): boolean {
  return mode === 'demo' && configured === '1';
}
