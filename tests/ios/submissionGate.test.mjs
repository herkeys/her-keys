import assert from 'node:assert/strict';
import test from 'node:test';
import { checkIosSubmission } from '../../scripts/verify-ios-submission.mjs';

test('public iOS submission requires the exact Production build and inspected IPA', () => {
  const approvedCommit = 'a'.repeat(40);
  const actualChecksum = 'b'.repeat(64);
  const id = '12345678-1234-1234-1234-123456789012';
  const build = { id, gitCommitHash: approvedCommit, platform: 'IOS', status: 'FINISHED',
    buildProfile: 'production', distribution: 'STORE', appBuildVersion: '5', appVersion: '1.0.0' };
  const inspection = { buildId: id, ipaSha256: actualChecksum, bundleIdentifier: 'com.herkeys.app',
    buildNumber: '5', appVersion: '1.0.0', compiledBackend: 'production',
    compiledSupabaseUrl: 'https://npykvnxnehlsdlbumzwk.supabase.co', publicKeyAcceptedByProject: true,
    serverCredentialsFound: false, stagingEndpointFound: false, compiledInitializerVerified: true };
  const input = { approvedCommit, actualChecksum, build, inspection };
  assert.deepEqual(checkIosSubmission(input), []);
  for (const changed of [
    { build: { ...build, buildProfile: 'store-sandbox' } },
    { build: { ...build, gitCommitHash: 'c'.repeat(40) } },
    { actualChecksum: 'c'.repeat(64) },
    { inspection: { ...inspection, compiledBackend: 'staging' } },
    { inspection: { ...inspection, serverCredentialsFound: true } },
    { inspection: { ...inspection, compiledInitializerVerified: false } },
  ]) assert.ok(checkIosSubmission({ ...input, ...changed }).length);
});
