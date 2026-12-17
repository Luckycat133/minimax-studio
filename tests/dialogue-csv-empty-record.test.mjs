import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleProject } from '../js/dialogue-core.mjs';
import { previewDialogueImport } from '../js/dialogue-state.mjs';
import { createProduction } from '../js/production-core.mjs';

const header = 'line_id,character,text';
const valid = 'L200,林舟,你好';
const preview = (...rows) => {
  const project = sampleProject();
  return previewDialogueImport(rows.join('\r\n'), createProduction(project), project);
};

test('dialogue CSV import rejects explicit empty records rather than dropping them', () => {
  for (const bad of [',,', '"","",""', '"  "," ",""', '""']) {
    for (const rows of [[header, bad, valid], [header, valid, bad], [bad, header, valid]]) {
      assert.throws(() => preview(...rows), /line_id|列数/);
    }
  }
});

test('dialogue CSV import still skips physically blank or whitespace-only lines', () => {
  const actual = preview('', '   \t', header, ' ', '', valid, '', '  ');
  assert.equal(actual.added, 1);
  assert.equal(actual.changed, 0);
  assert.equal(actual.next.project.lines.at(-1).text, '你好');
});
