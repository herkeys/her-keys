import type { DataMode } from './dataMode';

/**
 * Life Intelligence (EXPERIMENTAL, Phase II). OFF by default.
 *
 * It is on only when EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE is exactly "1" AND the app holds the FICTIONAL demo household.
 * A build that holds a real person's household ("empty" data mode) can never show it, whatever the variable says: public
 * activation is not authorized (OD-LI-05) and no real household may pass through the experimental pipeline.
 */
/**
 * Phase III WP11: the flag as the DOMAIN reads it. A static `process.env.EXPO_PUBLIC_...` member access, so Expo inlines it at
 * build time; read at call time so a test can exercise both paths. Never a secret.
 */
export function lifeIntelligenceConfigured(): string | undefined {
  return process.env.EXPO_PUBLIC_HERKEYS_LIFE_INTELLIGENCE;
}

export function lifeIntelligenceEnabled(mode: DataMode, configured: string | undefined): boolean {
  return mode === 'demo' && configured === '1';
}
