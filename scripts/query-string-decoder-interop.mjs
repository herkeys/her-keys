import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const router = createRequire(require.resolve('expo-router/package.json'));
const version = router('query-string/package.json').version;
if (version !== '7.1.3') throw new Error('Reassess the decoder compatibility adapter after upgrading query-string');

const entry = router.resolve('query-string');
const original = "const decodeComponent = require('decode-uri-component');";
const compatible = "const { default: decodeComponent } = require('decode-uri-component');";
const source = readFileSync(entry, 'utf8');
if (source.includes(compatible)) process.exit(0);
if (source.split(original).length !== 2) throw new Error('Unexpected query-string decoder import');
writeFileSync(entry, source.replace(original, compatible));
