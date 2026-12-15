import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// GitHub parses issue forms with a strict YAML loader. An unquoted date such as
// `placeholder: 2026-12-09` becomes a Date object, the form fails validation,
// and GitHub silently drops it from the New issue chooser.
const dir = new URL('../.github/ISSUE_TEMPLATE/', import.meta.url);

for (const file of readdirSync(dir).filter((f) => f.endsWith('.yml'))) {
  test(`${file} has no unquoted dates or times`, () => {
    const lines = readFileSync(new URL(file, dir), 'utf8').split('\n');
    const bad = lines
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /^\s*(-\s+)?[\w-]+:\s+\d{4}-\d{2}(-\d{2})?([ T].*)?\s*$/.test(line));
    assert.deepEqual(bad.map(({ n, line }) => `${n}: ${line.trim()}`), [], 'quote these values');
  });
}
