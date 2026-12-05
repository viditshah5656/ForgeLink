import test from 'node:test';
import assert from 'node:assert/strict';
import {GEMINI_MCP_TOOLS,isGeminiOAuthClient,filterToolsForGeminiClient} from './gemini-mcp-profile.mjs';
const google={client_name:'Google',redirect_uris:['https://oauth-redirect-sandbox.googleusercontent.com/','https://oauth-redirect-test.googleusercontent.com/','https://oauth-redirect.googleusercontent.com/']};
test('recognizes Google Gemini OAuth only with verified redirect hosts',()=>{
assert.equal(isGeminiOAuthClient(google),true);
assert.equal(isGeminiOAuthClient({...google,client_name:'Gemini Web'}),true);
assert.equal(isGeminiOAuthClient({...google,client_name:'ChatGPT'}),false);
assert.equal(isGeminiOAuthClient({...google,redirect_uris:['https://oauth-redirect.googleusercontent.com.evil.example']}),false);
assert.equal(isGeminiOAuthClient({...google,redirect_uris:['http://oauth-redirect.googleusercontent.com']}),false);
assert.equal(isGeminiOAuthClient({...google,redirect_uris:['https://accounts.google.com']}),false);
});
test('Gemini receives the full model-facing tool catalogue under the shared local policy',()=>{
 const other=Array.from({length:300},(_,i)=>({name:'utility_'+i}));
 const items=[...other,...GEMINI_MCP_TOOLS.map(name=>({name}))];
 assert.equal(filterToolsForGeminiClient(items,google),items);
 assert.equal(filterToolsForGeminiClient(items,{client_name:'ChatGPT'}),items);
 assert.equal(filterToolsForGeminiClient(items,null),items);
 assert.ok(GEMINI_MCP_TOOLS.includes('ai_mesh_exchange'));
 assert.ok(GEMINI_MCP_TOOLS.length<=24);
});
