import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const js = readFileSync(new URL('./renderer/src/main.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('./renderer/src/style.css', import.meta.url), 'utf8');
const match = js.match(/^function meter\(label,value,text\)\{[^\n]*\}/m);
assert.ok(match, 'meter renderer must remain available');
const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const meter = vm.runInNewContext(match[0] + ';meter', { esc });

test('system meters show accurate fill fractions across realistic percentages', () => {
  for (const [value, fraction] of [[0,0],[3,0.03],[12,0.12],[37.5,0.375],[64,0.64],[100,1]]) {
    const html = meter('CPU usage',value,value+'%');
    assert.ok(html.includes('transform:scaleX('+fraction+')'), 'incorrect fill for '+value+'%');
    assert.ok(html.includes('aria-valuenow="'+value.toFixed(1)+'"'));
  }
});
test('system meters clamp out-of-range and invalid readings', () => {
  for (const [value, fraction] of [[-25,0],[125,1],[Infinity,0],[-Infinity,0],[NaN,0],[undefined,0],[null,0]]) {
    const html = meter('Memory usage',value,'unknown');
    assert.ok(html.includes('transform:scaleX('+fraction+')'), 'unsafe fill for '+String(value));
    assert.ok(!html.includes('NaN'), 'must not leak NaN into visual meter');
  }
});
test('meter labels and output are escaped', () => {
  const html = meter('<img src=x>','5','<script>alert(1)</script>');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
});
test('meter CSS renders a clipping track with a fixed-size transform fill', () => {
  assert.match(css,/\.meter\{[^}]*overflow:hidden/);
  assert.match(css,/\.meter-fill\{[^}]*width:100%/);
  assert.match(css,/\.content \.overview-meters \.meter-fill\{/);
  assert.doesNotMatch(css,/\.meter i\{/);
});
