import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { z } from 'zod';
import { createIsolatedBrowserRuntime } from './isolated-browser-runtime.mjs';
import { registerIsolatedBrowserTools } from './isolated-browser-tools.mjs';

class FakeContents extends EventEmitter {
 constructor(owner){
  super();this.owner=owner;this.editorText='';this.responses=[];this.elements=[];this.sent=[];
  this.debugger={isAttached:()=>!!this.attached,attach:()=>{this.attached=true;},detach:()=>{this.attached=false;},
   sendCommand:async(method,input)=>{this.sent.push({method,input});if(method==='Input.insertText')this.editorText+=input.text;return {};}};
  this.session={setPermissionRequestHandler:()=>{},setPermissionCheckHandler:()=>{},on:()=>{},webRequest:{onBeforeRequest:()=>{}}};
 }
 setWindowOpenHandler(){}
 getURL(){return this.owner.url;}
 async executeJavaScript(source){
  if(source.includes('document.querySelectorAll(selector)'))return {messages:this.responses,generating:false};
  if(source.includes('document.querySelectorAll'))return this.elements;
  if(source.includes('draftLength'))return {tag:'TEXTAREA',type:'',autocomplete:'',contentEditable:false,disabled:false,readOnly:false,draftLength:this.editorText.length};
  if(source.includes('document.elementFromPoint'))return {tag:'TEXTAREA',type:'',text:'',autocomplete:'',href:''};
  if(source.includes('document.activeElement'))return {tag:'TEXTAREA',type:'',autocomplete:'',readOnly:false,disabled:false,contentEditable:false};
  return true;
 }
 async capturePage(){return {toPNG:()=>Buffer.from('test-screenshot')};}
}
class FakeWindow extends EventEmitter {
 constructor(options){super();this.options=options;this.url='about:blank';this.visible=false;this.destroyed=false;this.webContents=new FakeContents(this);FakeWindow.windows.push(this);}
 async loadURL(url){this.url=url;this.webContents.emit('did-navigate',{},url);this.webContents.emit('did-finish-load');}
 isDestroyed(){return this.destroyed;}
 isVisible(){return this.visible;}
 getTitle(){return 'Test provider';}
 show(){this.visible=true;}
 hide(){this.visible=false;}
 focus(){}
 destroy(){this.destroyed=true;this.emit('closed');}
 close(){this.destroy();}
}
FakeWindow.windows=[];

test('owner-bound provider workflow composes only into verified editors and never overwrites a draft',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'forgelink-browser-automation-'));
 const runtime=createIsolatedBrowserRuntime({BrowserWindow:FakeWindow,userData:root,dnsCheck:async()=>{},listenPort:0});
 try{
  await fs.writeFile(path.join(root,'desktop-config.json'),JSON.stringify({browserAgentEnabled:true,automationMode:'headless'}));
  await runtime.start();
  const chatgpt=await runtime.run('open',{provider:'chatgpt'});
  const repeated=await runtime.run('open',{provider:'chatgpt'});
  assert.equal(chatgpt.sessionId,repeated.sessionId,'opening same provider is idempotent');
  const browser=FakeWindow.windows.at(-1).webContents;
  browser.elements=[
   {tag:'TEXTAREA',role:'',label:'Chat with ChatGPT',editor:true,disabled:false,x:450,y:340},
   {tag:'BUTTON',role:'',label:'Send prompt',editor:false,disabled:false,x:490,y:390},
   {tag:'BUTTON',role:'',label:'Log in',editor:false,disabled:false,x:100,y:35}
  ];
  const state=await runtime.run('workspace',{sessionId:chatgpt.sessionId});
  assert.equal(state.readyForDraft,true);
  assert.equal(state.ownerSignInSuggested,true);
  assert.equal(state.editor.label,'Chat with ChatGPT');
  const draft=await runtime.run('compose',{sessionId:chatgpt.sessionId,text:'Safe test draft'});
  assert.equal(draft.drafted,true);
  assert.equal(draft.submitted,false);
  assert.equal(draft.draftVerified,true);
  assert.equal(browser.editorText,'Safe test draft');
  await assert.rejects(runtime.run('compose',{sessionId:chatgpt.sessionId,text:'overwrite'}),/already contains a draft/);
  assert.equal((await runtime.run('click_label',{sessionId:chatgpt.sessionId,label:'Send prompt'})).clicked,true);
  browser.elements.push({tag:'BUTTON',role:'',label:'Send prompt',editor:false,disabled:false,x:510,y:390});
  await assert.rejects(runtime.run('click_label',{sessionId:chatgpt.sessionId,label:'Send prompt'}),/Multiple matching elements/);
  assert.equal((await runtime.run('click_label',{sessionId:chatgpt.sessionId,label:'Send prompt',occurrence:1})).clicked,true);
  await runtime.owner({action:'reveal',sessionId:chatgpt.sessionId});
  await assert.rejects(runtime.run('workspace',{sessionId:chatgpt.sessionId}),/owner is using this browser window/);
  await runtime.owner({action:'hide',sessionId:chatgpt.sessionId});
  const gemini=await runtime.run('open',{provider:'gemini'});
  const g=FakeWindow.windows.at(-1).webContents;
  g.elements=[
   {tag:'DIV',role:'textbox',label:'Enter a prompt for Gemini',editor:true,disabled:false,x:500,y:420},
   {tag:'BUTTON',role:'',label:'Send message',editor:false,disabled:false,x:620,y:425}
  ];
  const composed=await runtime.run('compose',{sessionId:gemini.sessionId,text:'Safe submitted test',submit:true});
  assert.equal(composed.draftVerified,true);
  assert.equal(composed.submitted,true);
  assert.equal(composed.deliveryVerified,false,'a click is not proof of provider delivery');
  g.responses=['The assistant replied to the test.'];
  const response=await runtime.run('read_response',{sessionId:gemini.sessionId});
  assert.equal(response.responses[0].text,'The assistant replied to the test.');
  assert.equal(response.readOnly,true);
  await assert.rejects(runtime.run('compose',{sessionId:gemini.sessionId,text:'Another draft'}),/already contains a draft/);
  await assert.rejects(runtime.run('read_response',{sessionId:gemini.sessionId,limit:5}),/limit must be 1–3/);
  const generic=await runtime.run('open',{provider:'browser',url:'https://example.com'});
  await assert.rejects(runtime.run('compose',{sessionId:generic.sessionId,text:'No provider'}),/Provider-specific automation/);
  await runtime.run('close_all');
 }finally{await runtime.stop();await fs.rm(root,{recursive:true,force:true});}
});

test('observe delivers screenshot image plus safe element coordinates without leaking base64 into structured metadata',async()=>{
 const map=new Map();
 const server={registerTool:(name,_opts,handler)=>map.set(name,handler)};
 registerIsolatedBrowserTools(server,{z,common:{},command:async(action)=>action==='inspect'
  ?{sessionId:'test',elements:[{tag:'BUTTON',label:'Search',x:50,y:60}]}
  :{sessionId:'test',provider:'browser',url:'https://example.com/',data:'aGVsbG8=',mimeType:'image/png',width:640,height:480}});
 const observed=await map.get('browser_agent_observe')({sessionId:'test',limit:12});
 assert.equal(observed.content[0].type,'image');
 assert.equal(observed.content[0].mimeType,'image/png');
 assert.equal(observed.structuredContent.elementCount,1);
 assert.equal(observed.structuredContent.elements[0].label,'Search');
 assert.equal(observed.structuredContent.data,undefined);
});
