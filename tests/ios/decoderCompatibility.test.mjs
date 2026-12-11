import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

test('Router query decoder preserves normal and malformed callback values', () => {
  const require = createRequire(import.meta.url);
  const { parseQueryParams } = require('expo-router/build/fork/getStateFromPath-forks');
  const getParams = (query) => parseQueryParams('/today?' + query, { params: {} });
  assert.equal(getParams('code=abc%2B123').code, 'abc+123');
  assert.equal(getParams('state=one+two').state, 'one two');
  assert.equal(getParams('next=%2Fcalendar').next, '/calendar');
  assert.equal(getParams('token=%ZZ%2B').token, '%ZZ+');
});
