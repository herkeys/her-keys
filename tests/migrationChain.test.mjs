/**
 * THE MIGRATION CHAIN HOLDS TOGETHER (HK-F01-F13 integration, INT13-01) — a static check, no database needed.
 *
 * Integrating Features 09-13 found four chain defects no single feature could see: three migrations claimed one version
 * (20260922180000); Feature 10 edited two already-applied migrations in place; each additive migration re-declared sync_push and the
 * change-log check with only its OWN tables, so whichever applied last silently removed its siblings'; and Feature 09's migration was in
 * no harness chain. The backend harness proves the applied result (run.mjs); these tests make the same mistakes fail in the app suite,
 * in seconds, before anything is applied anywhere.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ADDITIVE_CHAIN,
  FULL_CHAIN,
  MIGRATIONS_DIR,
  POST_CERT_CHAIN,
  WAVE3_BASE_CHAIN,
  WAVE3_BASE_SHA256,
  WAVE3_TO_F13_CHAIN,
  migrationPath,
} from '../supabase/tests/migration-chain.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const text = (file) => readFileSync(migrationPath(file), 'utf8');
const lf = (file) => text(file).replace(/\r\n/g, '\n');
/** The tables Features 10-13 create. After the whole chain every one must be pushable and loggable. */
const FEATURE_TABLES = ['career_opportunities', 'rebuild_focuses', 'rebuild_focus_links', 'life_records', 'life_record_task_links', 'person_contexts', 'person_task_links'];

/** The quoted table names inside the LAST `marker ... end` span of a file, or null when the file does not declare it. */
function lastList(sql, marker, end) {
  const at = sql.lastIndexOf(marker);
  if (at < 0) return null;
  const stop = sql.indexOf(end, at);
  return [...sql.slice(at, stop).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}
const changeLogList = (sql) => lastList(sql, 'ADD CONSTRAINT change_log_entity_table_check', ']));');
const ownerPrivateList = (sql) => lastList(sql, "WHEN p_entity_table = ANY (ARRAY[", "]) THEN 'profile_id'");
const noRevisionList = (sql) => lastList(sql, 'v_has_revision := p_entity_table <> ALL (ARRAY[', ']);');

describe('the migration chain', () => {
  test('the migrations directory holds exactly the registered chain, in order, and nothing else', () => {
    const onDisk = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    assert.deepEqual(onDisk, FULL_CHAIN);
  });

  test('every migration version is unique and strictly increasing (no two files claim one version)', () => {
    const versions = FULL_CHAIN.map((f) => f.split('_')[0]);
    assert.equal(new Set(versions).size, versions.length, versions.join(', '));
    for (let i = 1; i < versions.length; i += 1) assert.ok(versions[i - 1] < versions[i], `${versions[i - 1]} !< ${versions[i]}`);
  });

  test('no migration that existed at WAVE3_BASE has changed by a single byte (an applied migration is never edited)', () => {
    assert.deepEqual(Object.keys(WAVE3_BASE_SHA256).sort(), [FULL_CHAIN[0], FULL_CHAIN[1], ...WAVE3_BASE_CHAIN.map((m) => m.file)].sort());
    for (const [file, sha] of Object.entries(WAVE3_BASE_SHA256)) {
      assert.equal(createHash('sha256').update(lf(file)).digest('hex'), sha, file);
    }
  });

  test('every migration the integration adds is LF on disk, pinned LF by .gitattributes, and opens, closes and asserts', () => {
    const attributes = readFileSync(join(REPO, '.gitattributes'), 'utf8');
    for (const { file } of WAVE3_TO_F13_CHAIN) {
      const sql = text(file);
      assert.ok(!sql.includes('\r'), `${file} holds a carriage return`);
      assert.ok(attributes.includes(`supabase/migrations/${file} text eol=lf`), `${file} is not pinned LF`);
      assert.match(sql, /^\s*BEGIN;\s*$/m, file);
      assert.ok(sql.trim().endsWith('SELECT private.assert_app_schema_secured();\n\nCOMMIT;'), `${file} does not end with the fail-closed assertion`);
    }
  });
});

describe('post-certification migration governance', () => {
  test('the environment-alignment migration stays registered, additive, and function-only at the schema level', () => {
    assert.deepEqual(POST_CERT_CHAIN.map((m) => [m.owner, m.file]), [
      ['ENV_ALIGN', '20260924183000_env_function_alignment.sql'],
      ['CAL_CONNECTIONS', '20260925141432_external_calendar_connections.sql'],
      ['WELCOME_EMAIL', '20261009020000_herkeys_welcome_email_receipts.sql'],
      ['V2_CONSENT', '20261009060000_v2_account_consents.sql'],
      ['ACCOUNT_DELETION', '20261014002726_account_deletion_lifecycle.sql'],
      ['ACCOUNT_DELETION_AUTH', '20261014012518_account_deletion_auth_reconciliation.sql'],
      ['ACCOUNT_DELETION_IDENTITY', '20261014014020_account_deletion_terminal_identity.sql'],
      ['ACCOUNT_DELETION_RETENTION', '20261014014620_account_deletion_proof_retention.sql'],
      ['ACCOUNT_DELETION_HISTORY', '20261014015835_account_deletion_cancelled_history_cleanup.sql'],
      ['ACCOUNT_DELETION_SHARED_RETRY', '20261014021410_account_deletion_shared_provider_retry.sql'],
      ['ACCOUNT_DELETION_OTHER_OWNERS', '20261014112400_account_deletion_orphan_shared_ownership.sql'],
      ['ACCOUNT_DELETION_HOUSEHOLD_LOCK', '20261014113517_account_deletion_household_lock.sql'],
      // Her Keys Premium Stage 1, governed by supabase/tests/82-premium-authorization.sql and 83-premium-decision-ledger.sql.
      ['PREMIUM_FOUNDATION', '20261015120000_premium_entitlement_foundation.sql'],
      ['PREMIUM_LEDGER', '20261015130000_premium_decision_ledger.sql'],
      ['PREMIUM_FRESHNESS', '20261015140000_premium_stale_projection_guard.sql'],
      ['PREMIUM_PURCHASE_READINESS', '20261016012000_premium_purchase_readiness.sql'],
      ['PREMIUM_CHECKOUT_SWITCH', '20261016013000_premium_checkout_independent_activation.sql'],
      ['AI_REPORTING', '20261017180000_ai_response_reporting.sql'],
      ['AI_REPORT_REVIEW', '20261017221825_ai_report_review_workflow.sql'],
      ['ACCOUNT_DELETION_V2', '20261019144729_account_deletion_v2_resource_certification.sql'],
      ['ACCOUNT_DELETION_OPTIONAL_WELCOME', '20261019151501_account_deletion_optional_welcome_inventory.sql'],
      ['ACCOUNT_DELETION_OVERDUE_MONITOR', '20261019152629_account_deletion_overdue_request_monitor.sql'],
      ['ACCOUNT_DELETION_PRIVATE_OWNERS', '20261019153801_account_deletion_private_household_owners.sql'],
      ['PREMIUM_SUBSCRIPTION_PERIOD', '20261021075347_premium_verified_subscription_period.sql'],
      ['PREMIUM_TEST_STORE_CHECKOUT', '20261021083447_premium_test_store_checkout_isolation.sql'],
      ['CALENDAR_OAUTH_COMPLETION', '20261113191332_calendar_oauth_authenticated_completion.sql'],
      ['PROVIDER_WRITE_GUARD_DEFINER', '20261113203431_provider_write_guard_definer.sql'],
      ['ACCOUNT_DELETION_RECOVERY_DELIVERY', '20261114020529_account_deletion_recovery_delivery.sql'],
      ['SERVER_TABLE_RLS_DENIALS', '20261118040247_explicit_server_table_denials.sql'],
      ['PREMIUM_DEACTIVATED_DENIAL', '20261118042005_premium_deactivated_denial.sql'],
      // Life Intelligence Phase III WP9 (local only; governed by tests/life-intelligence/wp9Migrations.test.mjs and supabase/tests/84-li03-capacity-pattern.sql).
      ['LI03_CAPACITY', '20261210090000_li03_capacity_meal_effort.sql'],
      ['LI03_PATTERN', '20261210091000_li03_pattern_ledger.sql'],
    ]);
    const sql = lf(POST_CERT_CHAIN[0].file);
    const executable = sql.replace(/--.*$/gm, '');
    const topLevel = executable.replace(/\$fn\$[\s\S]*?\$fn\$/g, () => '$fn$ BODY $fn$');
    assert.match(sql, /^\s*BEGIN;\s*$/m);
    assert.ok(sql.trim().endsWith('COMMIT;'));
    assert.match(topLevel, /CREATE OR REPLACE FUNCTION/);
    assert.doesNotMatch(topLevel, /\b(?:CREATE|ALTER|DROP)\s+TABLE\b|\bTRUNCATE\b|\bCREATE\s+(?:UNIQUE\s+)?INDEX\b|\bADD\s+CONSTRAINT\b|\bGRANT\b|\bREVOKE\b/i);
  });

  test('the Google Calendar migration is byte-identical to its reviewed blueprint, never edited, and service-only', () => {
    const file = '20260925141432_external_calendar_connections.sql';
    const sql = lf(file);
    // Applied to Staging and Production exactly as written: its bytes may never change (LF-normalized SHA-256).
    assert.equal(createHash('sha256').update(sql).digest('hex'), 'e40c85f328c9338dd8a19bdf07e80547c94e92aefb7768dac421572ea7fa1127');
    assert.equal(sql, readFileSync(join(REPO, 'supabase', 'blueprints', 'external_calendar_connections.sql'), 'utf8').replace(/\r\n/g, '\n'));

    const executable = sql.replace(/--.*$/gm, '');
    assert.deepEqual(
      [...executable.matchAll(/create table if not exists public\.(\w+)/gi)].map((m) => m[1]).sort(),
      ['calendar_oauth_states', 'external_calendar_connections'],
    );
    for (const table of ['calendar_oauth_states', 'external_calendar_connections']) {
      assert.match(executable, new RegExp(`alter table public\\.${table} enable row level security;`));
      assert.match(executable, new RegExp(`revoke all on table public\\.${table} from anon, authenticated;`));
      assert.match(executable, new RegExp(`grant select, insert, update, delete on table public\\.${table} to service_role;`));
    }
    // No client policy and no client grant: the mobile app never reads these tables (only the Edge Functions do).
    assert.doesNotMatch(executable, /create policy|to authenticated|to anon\b|grant\b[^;]*\bto\s+(?:public|authenticated|anon)\b/i);
    assert.doesNotMatch(executable, /\b(?:drop|truncate|alter\s+table\s+\S+\s+drop)\b/i);
    assert.ok(readFileSync(join(REPO, '.gitattributes'), 'utf8').includes(`supabase/migrations/${file} text eol=lf`), 'not pinned LF');
  });
});

describe('a re-declaration never drops an earlier registration', () => {
  // Walk the chain in order. Each file that re-declares the change-log check or sync_push must carry EVERY name the previous
  // declaration carried: a later migration may add, never silently take away.
  const declarations = (read) => {
    const out = [];
    for (const file of FULL_CHAIN) {
      const list = read(lf(file));
      if (list !== null) out.push({ file, list });
    }
    return out;
  };

  for (const [what, read] of [['change_log_entity_table_check', changeLogList], ['the sync_push owner-private allow-list', ownerPrivateList], ['the sync_push no-revision list', noRevisionList]]) {
    test(`${what}: each re-declaration is a superset of the one before it`, () => {
      const decls = declarations(read);
      assert.ok(decls.length >= 2, `${what} is declared ${decls.length} time(s)`);
      for (let i = 1; i < decls.length; i += 1) {
        const dropped = decls[i - 1].list.filter((name) => !decls[i].list.includes(name));
        assert.deepEqual(dropped, [], `${decls[i].file} dropped ${dropped.join(', ')} that ${decls[i - 1].file} declared`);
      }
    });
  }

  test('after the whole chain, the change-log check and the sync_push allow-list name every feature table', () => {
    const lastLog = declarations(changeLogList).at(-1).list;
    const lastPush = declarations(ownerPrivateList).at(-1).list;
    assert.deepEqual(FEATURE_TABLES.filter((t) => !lastLog.includes(t)), []);
    assert.deepEqual(FEATURE_TABLES.filter((t) => !lastPush.includes(t)), []);
  });

  test('HK13-D24: after the whole chain, each owner-private uniqueness rule is PER OWNER (its last definition names profile_id)', () => {
    const lastDefinition = (name) => {
      let last = null;
      for (const file of FULL_CHAIN) {
        const code = lf(file).replace(/--.*$/gm, '');
        const index = [...code.matchAll(new RegExp(`CREATE UNIQUE INDEX ${name}\\s+ON public\\.\\w+ \\(([^;]*?)\\)(?: WHERE[^;]*)?;`, 'g'))].at(-1);
        const constraint = [...code.matchAll(new RegExp(`ADD CONSTRAINT ${name} UNIQUE \\(([^)]*)\\)`, 'g'))].at(-1);
        if (index || constraint) last = { file, columns: (index ?? constraint)[1] };
      }
      return last;
    };
    for (const name of ['responsibilities_one_live_owner_uq', 'dependencies_live_edge_uq', 'recurrence_rules_one_active_rule_uq', 'system_steps_system_position_key']) {
      const last = lastDefinition(name);
      assert.ok(last, `${name} is defined somewhere in the chain`);
      assert.match(last.columns, /\bprofile_id\b/, `${name}, last defined in ${last.file}: (${last.columns}) spans the household`);
    }
  });

  test('each feature migration registers its own tables in the SAME file that creates them (so every prefix of the chain works)', () => {
    for (const { file, owner } of ADDITIVE_CHAIN) {
      // The versioned account-consent audit ledger is not a household-sync
      // feature table: its separate governance suite verifies account RLS,
      // no UPDATE/DELETE, and server-only receipt ID/timestamps. Keep the
      // feature-specific sync + change-log enforcement unchanged for all
      // existing migrations.
      // Lifecycle control/credential tables are service-only operational data,
      // covered by real-SQL denial tests; they must never enter household sync.
      if (owner === 'V2_CONSENT' || owner.startsWith('ACCOUNT_DELETION')) continue;
      if (owner === 'V2_CONSENT') continue;
      // Likewise the Premium tables are NOT household-sync tables: they are service-only (entitlement, usage, audit, events) or an
      // owner-read receipt ledger, never pushed or pulled by sync_push/sync_pull. Their governance suites (82/83) verify RLS forced,
      // no client grant beyond the receipt read, and that no customer-data policy references them.
      if (owner === 'PREMIUM_FOUNDATION' || owner === 'PREMIUM_LEDGER') continue;
      const sql = lf(file);
      const created = [...sql.replace(/--.*$/gm, '').matchAll(/CREATE TABLE public\.(\w+)/g)].map((m) => m[1]);
      if (created.length === 0) continue;
      assert.deepEqual(created.filter((t) => !changeLogList(sql).includes(t)), [], `${file}: change log`);
      assert.deepEqual(created.filter((t) => !ownerPrivateList(sql).includes(t)), [], `${file}: sync_push`);
    }
  });
});
