#!/usr/bin/env node
/**
 * Life Intelligence Phase III · WP9 — the schema fingerprint of the two LOCAL migrations, by the int13 method (int13-fingerprint.mjs):
 *
 *   li03fp_before  every migration BEFORE Migration A (the Phase II head's chain)
 *   li03fp_steps   the same, then Migration A (snapshot), then Migration B (snapshot)
 *   li03fp_fresh   the WHOLE chain in one go (a fresh install)
 *
 * Each LI03 migration's delta is diff(snapshot before it, snapshot after it), so every changed fact is attributed to exactly one
 * migration. The step database after Migration B must equal the fresh install fact for fact. All three are scratch databases: a
 * bare CREATE DATABASE lacks seven Supabase-init privilege facts the shared default database has (local-fingerprint recipe), so the
 * absolute numbers here are SCRATCH numbers and only the deltas carry over to any other database.
 *
 *   node supabase/tools/li03-fingerprint.mjs            derive and print, write nothing
 *   node supabase/tools/li03-fingerprint.mjs --write    also write baselines/li03-local-fingerprint.json
 *
 * LOCAL ONLY: creates and drops only li03fp_*; never touches the shared default database; never contacts a remote project.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const CONTAINER = process.env.HERKEYS_LOCAL_DB_CONTAINER ?? 'supabase_db_Her_Keys';
const OUT = join(HERE, 'baselines', 'li03-local-fingerprint.json');
const { BASELINE, SHIPPING, ADDITIVE_CHAIN, migrationPath } = await import(pathToFileURL(join(REPO, 'supabase', 'tests', 'migration-chain.mjs')).href);
const { buildSql } = await import(pathToFileURL(join(HERE, 'schema-fingerprint.mjs')).href);

const docker = (args, input) => execFileSync('docker', ['exec', '-i', CONTAINER, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const admin = (sql) => docker(['psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-Atc', sql]);
const apply = (db, file) => docker(['psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, '-f', '-'], readFileSync(file, 'utf8'));
function build(db, files) {
  admin(`DROP DATABASE IF EXISTS ${db} WITH (FORCE);`);
  admin(`CREATE DATABASE ${db};`);
  apply(db, join(REPO, 'supabase', 'tests', 'helpers', '00-auth-stub.sql'));
  for (const f of files) apply(db, migrationPath(f));
}
function detailRows(db) {
  const out = docker(['psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, '-At', '-0', '-F', '|', '-f', '-'], buildSql('detail'));
  return out.split(String.fromCharCode(0)).filter((r) => /^[a-z_.]+[|]/.test(r)).map((r) => { const at = r.indexOf('|'); return [r.slice(0, at), r.slice(at + 1)]; });
}
const byBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const md5 = (t) => createHash('md5').update(t, 'utf8').digest('hex');
function digestsOf(rows) {
  const dims = new Map();
  for (const [d, l] of rows) { if (!dims.has(d)) dims.set(d, []); dims.get(d).push(l); }
  const dimensions = {};
  for (const [d, lines] of [...dims].sort((a, b) => byBytes(a[0], b[0]))) dimensions[d] = { items: lines.length, digest: md5([...lines].sort(byBytes).join('\n')) };
  const gated = Object.entries(dimensions).filter(([n]) => !n.startsWith('info.'));
  return { items: gated.reduce((s, [, v]) => s + v.items, 0), digest: md5(gated.map(([n, v]) => `${n}=${v.digest}`).join('\n')) };
}
const SEP = String.fromCharCode(0);
const key = ([d, l]) => d + SEP + l;
const diff = (before, after) => { const b = new Set(before.map(key)); const a = new Set(after.map(key)); return { added: after.filter((r) => !b.has(key(r))), removed: before.filter((r) => !a.has(key(r))) }; };
const tally = (rows) => Object.fromEntries(Object.entries(rows.reduce((acc, [d]) => ({ ...acc, [d]: (acc[d] ?? 0) + 1 }), {})).sort(([x], [y]) => byBytes(x, y)));
const named = (rows) => rows.filter(([d]) => ['columns', 'constraints', 'functions', 'triggers', 'indexes', 'relations', 'policies'].includes(d)).map(([d, l]) => `${d}: ${l.split('|').slice(0, 3).join('|')}`).sort(byBytes);

const LI03 = ['LI03_CAPACITY', 'LI03_PATTERN'];
const prior = [BASELINE, SHIPPING, ...ADDITIVE_CHAIN.filter((m) => !LI03.includes(m.owner)).map((m) => m.file)];
const [a, b] = LI03.map((o) => ADDITIVE_CHAIN.find((m) => m.owner === o).file);
try {
  build('li03fp_before', prior);
  const before = detailRows('li03fp_before');
  build('li03fp_steps', prior);
  apply('li03fp_steps', migrationPath(a));
  const afterA = detailRows('li03fp_steps');
  apply('li03fp_steps', migrationPath(b));
  const afterB = detailRows('li03fp_steps');
  build('li03fp_fresh', [BASELINE, SHIPPING, ...ADDITIVE_CHAIN.map((m) => m.file)]);
  const fresh = detailRows('li03fp_fresh');

  const dA = diff(before, afterA);
  const dB = diff(afterA, afterB);
  const upgradeEqualsFresh = diff(afterB, fresh).added.length === 0 && diff(afterB, fresh).removed.length === 0;
  const result = {
    tool: 'herkeys-schema-fingerprint',
    toolVersion: 1,
    label: 'Life Intelligence Phase III WP9: the two LOCAL-ONLY additive migrations, measured on scratch databases (supabase/tools/li03-fingerprint.mjs). Absolute numbers are scratch-database numbers; the per-migration deltas apply to any database that holds the chain before them.',
    searchPath: "''",
    scope: ['public', 'private'],
    beforeLi03Scratch: digestsOf(before),
    afterLi03Scratch: digestsOf(afterB),
    upgradeEqualsFreshInstall: upgradeEqualsFresh,
    perMigration: {
      LI03_CAPACITY: { file: a, added: tally(dA.added), removed: tally(dA.removed), facts: named(dA.added) },
      LI03_PATTERN: { file: b, added: tally(dB.added), removed: tally(dB.removed), facts: named(dB.added) },
    },
  };
  console.log(JSON.stringify({ ...result, perMigration: Object.fromEntries(Object.entries(result.perMigration).map(([k, v]) => [k, { ...v, facts: v.facts.length }])) }, null, 2));
  if (!upgradeEqualsFresh) { console.error('DRIFT: the upgraded database differs from a fresh install'); process.exitCode = 1; }
  if (dA.removed.length || dB.removed.length) { console.error('A LI03 migration REMOVED a schema fact: it is not purely additive'); process.exitCode = 1; }
  if (process.argv.includes('--write') && !process.exitCode) writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');
} finally {
  for (const db of ['li03fp_before', 'li03fp_steps', 'li03fp_fresh']) admin(`DROP DATABASE IF EXISTS ${db} WITH (FORCE);`);
}
