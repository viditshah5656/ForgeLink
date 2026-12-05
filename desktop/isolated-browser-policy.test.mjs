import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAgentUrl,isPublicAddress,requirePublicDns,requireViewport,requireCoordinates,requireText,requireKey,assertClickTarget,assertEditor,assertAgentEnabled } from './isolated-browser-policy.mjs';
import { createBrowserAgentClient } from './isolated-browser-client.mjs';
test('public HTTPS allowed; private destinations, credentials, account pages blocked',()=>{
 assert.equal(validateAgentUrl('https://example.com/path'),'https://example.com/path');
 assert.equal(validateAgentUrl('https://gemini.google.com/app'),'https://gemini.google.com/app');
 for(const u of ['http://example.com','file:///C:/foo','https://127.0.0.1','https://localhost','https://router.local','https://chatgpt.com/settings','https://gemini.google.com/account','https://accounts.google.com/v3/signin/identifier','https://x:y@example.com'])assert.throws(()=>validateAgentUrl(u));
});
test('DNS responses must be entirely public',async()=>{
 assert.equal(isPublicAddress('8.8.8.8'),true);
 for(const address of ['127.0.0.1','192.168.1.10','10.0.0.2','169.254.0.3','172.16.1.2','100.100.100.100','192.0.2.1','198.51.100.2','203.0.113.6','::1','fe80::1','fea0::1','fc00::a'])assert.equal(isPublicAddress(address),false);
 await assert.rejects(requirePublicDns('https://example.com',async()=>[{address:'8.8.8.8'},{address:'10.0.0.1'}]));
 await requirePublicDns('https://example.com',async()=>[{address:'8.8.8.8'}]);
});
test('viewport and input are bounded',()=>{
 assert.deepEqual(requireViewport(1280,720),{width:1280,height:720});assert.throws(()=>requireViewport(1,1));
 assert.deepEqual(requireCoordinates(1279,719,1280,720),{x:1279,y:719});assert.throws(()=>requireCoordinates(1280,0,1280,720));
 assert.equal(requireText('hello'),'hello');assert.throws(()=>requireText('x'.repeat(4001)));
 assert.equal(requireKey('Enter').windowsVirtualKeyCode,13);assert.throws(()=>requireKey('Control'));
});
test('private fields and sensitive clicks rejected',()=>{
 assert.throws(()=>assertClickTarget({text:'Buy now'},'https://example.com'));
 assert.throws(()=>assertClickTarget({type:'password'},'https://example.com'));
 assert.throws(()=>assertClickTarget({href:'/settings'},'https://chatgpt.com'));
 assert.doesNotThrow(()=>assertClickTarget({text:'Send'},'https://chatgpt.com'));
 assert.equal(assertEditor({tag:'TEXTAREA'}),true);
 assert.throws(()=>assertEditor({tag:'INPUT',type:'password'}));
 assert.throws(()=>assertEditor({tag:'INPUT',type:'text',autocomplete:'one-time-code'}));
});
test('owner opt-in, headless mode and safety trip enforced',()=>{
 assert.throws(()=>assertAgentEnabled({browserAgentEnabled:false,automationMode:'headless'}));
 assert.throws(()=>assertAgentEnabled({browserAgentEnabled:true,automationMode:'off'}));
 assert.throws(()=>assertAgentEnabled({browserAgentEnabled:true,automationMode:'headless'},{tripped:true}));
 assert.equal(assertAgentEnabled({browserAgentEnabled:true,automationMode:'headless'},{tripped:false}),true);
});
test('missing desktop browser engine reports actionable error',async()=>{
 await assert.rejects(createBrowserAgentClient({dataDir:'Z:\\not-installed'} )('open'),/offline/i);
});
