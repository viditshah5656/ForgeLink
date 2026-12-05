import test from 'node:test';
import assert from 'node:assert/strict';
import { registerIsolatedBrowserTools } from './isolated-browser-tools.mjs';
import { z } from 'zod';
test('all isolated browser tools register under one provider-neutral MCP namespace',()=>{
 const tools=new Map();const events=[];
 const server={registerTool:(name,schema,handler)=>tools.set(name,{schema,handler})};
 registerIsolatedBrowserTools(server,{z,common:{},command:async(action,args)=>{events.push({action,args});return action==='snapshot'?{sessionId:args.sessionId,data:Buffer.from('png').toString('base64'),width:100,height:50}:{ok:true,action};}});
 const names=['status','open','navigate','inspect','workspace','click_label','compose','read_response','observe','snapshot','move','click','type','scroll','key','close','close_all'];
 assert.deepEqual([...tools.keys()],names.map(n=>'browser_agent_'+n));
 assert.equal(tools.get('browser_agent_snapshot').schema.annotations.readOnlyHint,true);
 assert.equal(tools.get('browser_agent_inspect').schema.annotations.readOnlyHint,true);
 assert.equal(tools.get('browser_agent_type').schema.annotations.readOnlyHint,false);
});
test('MCP snapshot returns image, and never serializes base64 into metadata',async()=>{
 const tools=new Map();
 registerIsolatedBrowserTools({registerTool:(name,options,fn)=>tools.set(name,fn)},{z,common:{},command:async()=>({sessionId:'id',data:'aGVsbG8=',mimeType:'image/png'})});
 const shot=await tools.get('browser_agent_snapshot')({sessionId:'id'});
 assert.equal(shot.content[0].type,'image');
 assert.equal(shot.content[0].data,'aGVsbG8=');
 assert.equal(shot.structuredContent.data,undefined);
});
