import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const css = await fs.readFile(new URL('./renderer/src/style.css', import.meta.url), 'utf8');
const renderer = await fs.readFile(new URL('./renderer/src/main.js', import.meta.url), 'utf8');

test('Control Center uses a cohesive frosted-glass visual system', () => {
  assert.match(css, /--glass-blur:26px/);
  assert.match(css, /html,body,#app\{background:transparent\}/);
  assert.match(css, /backdrop-filter:blur\(var\(--glass-blur\)\) saturate\(150%\)/);
  assert.match(css, /radial-gradient\(ellipse at 12% 0%/);
  assert.match(css, /\.sidebar\{[\s\S]*?background:linear-gradient\(180deg,rgba\(12,22,42/);
  assert.match(css, /\.nav\.active\{[\s\S]*?box-shadow:inset 3px 0 #91c5ff/);
  assert.match(css, /\.content \.panel[\s\S]*?rgba\(255,255,255,\.095\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /\.content:has\(> \.tool-catalog-page\)\{background:radial-gradient/);
  assert.match(css, /\.content \.tool-catalog-page \.tool-row strong\{color:#eff5ff\}/);
  assert.match(css, /\.content \.tool-catalog-page \.tool-search\{[\s\S]*?background:rgba\(4,12,25,\.66\)/);
  assert.match(css, /\.content \.hero-status\{[\s\S]*?background:linear-gradient\(135deg,rgba\(7,17,34,\.78\)/);
});

test('responsive navigation preserves labels and glass grids collapse cleanly', () => {
  assert.match(css, /@media\(max-width:820px\)[\s\S]*?\.nav span\{display:inline\}/);
  assert.match(css, /@media\(max-width:620px\)[\s\S]*?\.sidebar\{display:flex/);
  assert.match(css, /@media\(max-width:960px\)\{[\s\S]*?\.agent-runtime-grid\{grid-template-columns:1fr\}/);
});

test('Agent Runtime shows concise operational cards without redundant explanations', () => {
  assert.match(renderer, /function agents\(\)[\s\S]*?agent-runtime-grid/);
  assert.match(renderer, /<h3>Workflows<\/h3>/);
  assert.match(renderer, /<h3>Swarms<\/h3>/);
  assert.match(renderer, /<h3>Workers<\/h3>/);
  assert.doesNotMatch(renderer, /Workflows, workers and swarms\./);
  assert.doesNotMatch(renderer, /Track engineering workflows, worker assignments, task progress and generated artifacts\./);
  assert.doesNotMatch(renderer, /EXECUTION MODEL/);
  assert.doesNotMatch(renderer, /The coordinator divides the goal/);
  assert.match(renderer, /function compactId\(value\)/);
  assert.ok(renderer.includes("title=\"'+esc(fullId||title)+'\">"));
  assert.match(renderer, /title=/);
});

test('shell does not repeat page descriptions or generic local-service tagline', () => {
  assert.doesNotMatch(renderer, /PAGE_INFO/);
  assert.doesNotMatch(renderer, /Runs locally on this computer\. Your approved files remain under your control\./);
  assert.match(renderer, /<div class="page-title"><h1>'\+title\+'<\/h1><\/div>/);
});
