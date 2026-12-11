import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const productionProject = 'https://npykvnxnehlsdlbumzwk.supabase.co';
const sha256 = /^[a-f0-9]{64}$/;
const commitSha = /^[a-f0-9]{40}$/;
const buildId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** metadata comes from EAS build:view; inspection is the signed IPA review record. */
export function checkIosSubmission({ approvedCommit, build, inspection, actualChecksum }) {
  const failures = [];
  if (!commitSha.test(approvedCommit ?? '') || build.gitCommitHash !== approvedCommit) failures.push('EAS source differs from the approved commit');
  if (!buildId.test(build.id ?? '') || build.id !== inspection.buildId) failures.push('EAS build ID differs from the inspection record');
  if (build.platform !== 'IOS' || build.status !== 'FINISHED' || build.buildProfile !== 'production' || build.distribution !== 'STORE') {
    failures.push('A finished iOS store build from the production profile is required');
  }
  if (!sha256.test(actualChecksum ?? '') || actualChecksum !== inspection.ipaSha256) failures.push('IPA differs from the inspected artifact');
  if (inspection.bundleIdentifier !== 'com.herkeys.app' || !inspection.buildNumber || inspection.buildNumber !== build.appBuildVersion || !inspection.appVersion || inspection.appVersion !== build.appVersion) {
    failures.push('IPA identity differs from the EAS build record');
  }
  if (inspection.compiledBackend !== 'production' || inspection.compiledSupabaseUrl !== productionProject ||
      inspection.publicKeyAcceptedByProject !== true || inspection.serverCredentialsFound !== false ||
      inspection.stagingEndpointFound !== false || inspection.compiledInitializerVerified !== true) {
    failures.push('Compiled Production configuration and credential inspection are required');
  }
  return failures;
}

async function main() {
  const [approvedCommit, metadataPath, inspectionPath, ipaPath] = process.argv.slice(2);
  if (!ipaPath) throw new Error('Usage: node scripts/verify-ios-submission.mjs <approved-sha> <eas-build.json> <ipa-inspection.json> <ipa-path>');
  const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  const build = readJson(metadataPath);
  const inspection = readJson(inspectionPath);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(ipaPath)) hash.update(chunk);
  const failures = checkIosSubmission({ approvedCommit, build, inspection, actualChecksum: hash.digest('hex') });
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('Certified EAS build ID:', build.id);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
