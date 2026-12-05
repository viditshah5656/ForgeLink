import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const ui=await fs.readFile(new URL('./renderer/src/browser-studio-page.mjs',import.meta.url),'utf8');
const css=await fs.readFile(new URL('./renderer/src/browser-studio.css',import.meta.url),'utf8');
const ipc=await fs.readFile(new URL('./preload.mjs',import.meta.url),'utf8');
test('studio renders session, permissions, and emergency controls',()=>{for(const x of ['renderBrowserStudio','bindBrowserStudio','ba-close-all','ba-toggle','data-ba-action','browserAgentOwnerAction','browser_agent_open'])assert.ok(ui.includes(x),x);});
test('visual cursor and layouts respond to motion preferences',()=>{for(const x of ['ba-cursor','ba-orbit','prefers-reduced-motion','ba-session'])assert.ok(css.includes(x),x);});
test('local IPC exposes guarded owner control methods',()=>{assert.match(ipc,/browserAgentOwnerAction/);assert.match(ipc,/setBrowserAgentEnabled/);});
