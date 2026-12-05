import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createIsolatedBrowserRuntime } from './isolated-browser-runtime.mjs';
import { createBrowserAgentClient } from './isolated-browser-client.mjs';

class FakeWebContents extends EventEmitter {
 constructor(owner){
  super();this.owner=owner;this.calls=[];this.sent=[];this.password=false;
  this.debugger={isAttached:()=>this.attached===true,attach:()=>{this.attached=true;},detach:()=>{this.attached=false;},sendCommand:async(method,input)=>{this.sent.push({method,input});return {};}};
  this.session={
   setPermissionRequestHandler:()=>{},setPermissionCheckHandler:()=>{},on:()=>{},
   webRequest:{onBeforeRequest:(handler)=>{this.beforeRequest=handler;}}
  };
 }
 setWindowOpenHandler(handler){this.openHandler=handler;}
 getURL(){return this.owner.currentUrl;}
 getTitle(){return 'Fake Chromium title';}
 async executeJavaScript(source){
  this.calls.push(source);
  if(source.includes('document.querySelectorAll'))return [{index:0,tag:'BUTTON',role:'',label:'Send message',editor:false,disabled:false,x:400,y:320,width:80,height:32}];
  if(source.includes('const form=e?.closest'))return this.dangerousEnter?{tag:'BUTTON',text:'Delete account',href:'',type:''}:{tag:'BUTTON',text:'Send message',href:'',type:''};
  if(source.includes('document.elementFromPoint'))return {tag:'BUTTON',type:'',text:'Send message',href:''};
  if(source.includes('document.activeElement'))return {tag:'TEXTAREA',type:'',readOnly:false,disabled:false,contentEditable:false};
  return true;
 }
 async capturePage(){return {toPNG:()=>Buffer.from('mock-png-data')};}
}
class FakeBrowserWindow extends EventEmitter {
 constructor(options){super();this.options=options;this.visible=false;this.destroyed=false;this.currentUrl='about:blank';this.webContents=new FakeWebContents(this);FakeBrowserWindow.instances.push(this);}
 async loadURL(value){this.currentUrl=value;this.webContents.emit('did-navigate',{},value);this.webContents.emit('did-finish-load');}
 getTitle(){return 'ForgeLink Test Browser';}
 isDestroyed(){return this.destroyed;}
 isVisible(){return this.visible;}
 show(){this.visible=true;}
 hide(){this.visible=false;}
 focus(){}
 destroy(){this.destroyed=true;this.emit('closed');}
 close(){this.destroy();}
}
FakeBrowserWindow.instances=[];

test('isolated runtime, protected localhost bridge, neon cursor and owner handoff work without native input',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'forgelink-agent-test-'));
 const config=path.join(root,'desktop-config.json');
 const runtime=createIsolatedBrowserRuntime({BrowserWindow:FakeBrowserWindow,userData:root,listenPort:0,dnsCheck:async()=>true});
 try{
  await fs.writeFile(config,JSON.stringify({automationMode:'headless',browserAgentEnabled:true}));
  const started=await runtime.start();
  assert.equal(started.online,true);
  const local=JSON.parse(await fs.readFile(path.join(root,'agent-browser-control.json'),'utf8'));
  assert.ok(local.port>0);
  const cmd=createBrowserAgentClient({dataDir:root,port:local.port});
  const url='http://127.0.0.1:'+local.port+'/command';
  const unauthorized=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"status"}'});
  assert.equal(unauthorized.status,401);
  const origin=await fetch(url,{method:'POST',headers:{'x-forgelink-browser-token':local.token,'origin':'https://attacker.example'},body:'{"action":"status"}'});
  assert.equal(origin.status,403);
  const agent=await cmd('open',{provider:'chatgpt',url:'https://example.com',width:900,height:600});
  assert.equal(agent.provider,'chatgpt');
  assert.equal((await cmd('status')).sessions.length,1);
  const id=agent.sessionId;
  const discovered=await cmd('inspect',{sessionId:id,limit:10});
  assert.deepEqual(discovered.elements.map(e=>e.label),['Send message']);
  await cmd('move',{sessionId:id,x:400,y:320});
  await cmd('click',{sessionId:id,x:400,y:320});
  const typed=await cmd('type',{sessionId:id,text:'Hello from independent ForgeLink cursor'});
  assert.equal(typed.insertedCharacters,39);
  await cmd('scroll',{sessionId:id,deltaY:100});
  await cmd('key',{sessionId:id,key:'Enter'});
  const dangerWindow=FakeBrowserWindow.instances.at(-1);
  dangerWindow.webContents.dangerousEnter=true;
  await assert.rejects(cmd('key',{sessionId:id,key:'Enter'}),/Consequential actions/);
  dangerWindow.webContents.dangerousEnter=false;
  const shot=await cmd('snapshot',{sessionId:id});
  assert.equal(shot.mimeType,'image/png');
  assert.equal(shot.data,Buffer.from('mock-png-data').toString('base64'));
  const current=FakeBrowserWindow.instances.at(-1);
  assert.ok(current.webContents.calls.some(s=>s.includes('forgelink-ghost-cursor')));
  assert.ok(current.webContents.calls.some(s=>s.includes('CHATGPT AI')));
  assert.ok(current.webContents.sent.some(c=>c.method==='Input.dispatchMouseEvent'));
  assert.ok(current.webContents.sent.some(c=>c.method==='Input.insertText'));
  assert.equal(current.visible,false);
  assert.equal(current.options.webPreferences.nodeIntegration,false);
  assert.equal(current.options.webPreferences.sandbox,true);
  assert.equal(current.options.webPreferences.offscreen,true);
  await runtime.owner({action:'reveal',sessionId:id});
  await assert.rejects(cmd('click',{sessionId:id,x:20,y:20}),/owner is using/i);
  await runtime.owner({action:'hide',sessionId:id});
  assert.equal((await cmd('close',{sessionId:id})).closed,true);
  assert.equal((await cmd('status')).sessions.length,0);
  const newSession=await cmd('open',{provider:'browser',url:'https://example.com'});
  await fs.writeFile(config,JSON.stringify({automationMode:'off',browserAgentEnabled:true}));
  await assert.rejects(cmd('type',{sessionId:newSession.sessionId,text:'Blocked'}),/HEADLESS_DISABLED/);
  await cmd('close_all');
  assert.equal((await cmd('status')).sessions.length,0);
 }finally{await runtime.stop();await fs.rm(root,{recursive:true,force:true});}
});
