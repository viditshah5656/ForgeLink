import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const renderer = await fs.readFile(new URL('./renderer/src/main.js', import.meta.url), 'utf8');
const css = await fs.readFile(new URL('./renderer/src/style.css', import.meta.url), 'utf8');

test('renderer includes separate provider logos for Google Gemini, ChatGPT OpenAI, Claude, and IDEs', () => {
  assert.match(renderer, /function providerLogo\(id\)/);
  assert.match(renderer, /pid==='google-gemini'/);
  assert.match(renderer, /pid==='openai-chatgpt'/);
  assert.match(renderer, /pid==='anthropic-claude'/);
  assert.match(renderer, /pid==='cursor'/);
  assert.match(renderer, /pid==='vscode'/);
  assert.match(renderer, /pid==='windsurf'/);
  assert.match(renderer, /pid==='cline'/);
});

test('Overview and AI Connectors render separate connected account cards with details', () => {
  assert.match(renderer, /function connectedAccountCard\(account\)/);
  assert.match(renderer, /function connectedAccountsSection\(compact\)/);
  assert.match(renderer, /connectedAccountsSection\(true\)/);
  assert.match(renderer, /connectedAccountsSection\(false\)/);
  assert.match(renderer, /Origin \/ Callback/);
  assert.match(renderer, /Activity &amp; Session/);
});

test('CSS defines brand-tinted logo wrappers and connected-accounts grid', () => {
  assert.match(css, /\.connected-accounts-grid/);
  assert.match(css, /\.account-card/);
  assert.match(css, /\.account-logo-google-gemini/);
  assert.match(css, /\.account-logo-openai-chatgpt/);
  assert.match(css, /\.account-logo-anthropic-claude/);
});
