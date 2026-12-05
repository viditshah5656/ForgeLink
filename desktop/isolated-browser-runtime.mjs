import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { assertAgentEnabled,validateAgentUrl,requirePublicDns,requireViewport,requireCoordinates,requireText,requireKey,assertClickTarget,assertEditor } from './isolated-browser-policy.mjs';

const MAX_SESSIONS=3;
const IDLE_TIMEOUT=15*60*1000;
const MAX_CAPTURE=7*1024*1024;
const MAX_PAYLOAD=16*1024;
const CONTROL_PORT=24127;
const ALLOW_INTERNAL_RESOURCE=new Set(['blob:','data:']);
const PROVIDERS={chatgpt:'https://chatgpt.com/',gemini:'https://gemini.google.com/app',browser:'https://example.com/'};

function cursorJs(x,y,active=false,provider='browser') {
  const tone=provider==='gemini'?'#b69cff':provider==='chatgpt'?'#67f3c3':'#81caff';
  const label=provider==='gemini'?'GEMINI AI':provider==='chatgpt'?'CHATGPT AI':'AI AGENT';
  const markup=
    '<span style="position:absolute;top:-17px;left:-17px;width:64px;height:64px;border-radius:50%;background:radial-gradient(circle,'+tone+'55 0%,transparent 70%);filter:blur(5px)"></span>'+
    '<svg width="29" height="37" viewBox="0 0 29 37" aria-hidden="true" style="position:relative;overflow:visible;filter:drop-shadow(0 2px 2px #081526bb) drop-shadow(0 0 8px '+tone+')"><path d="M2 2 L3.7 29 L10 22.8 L15 34 L20 31.5 L14.5 19.5 L26 18 Z" fill="#f6fbff" stroke="#233552" stroke-width="1.6" stroke-linejoin="round"/><path d="M5 6 L6 23 L11 18.9 L21 17 Z" fill="'+tone+'" opacity=".42"/></svg>'+
    '<span style="position:absolute;top:33px;left:22px;white-space:nowrap;padding:5px 9px;border:1px solid '+tone+'66;border-radius:7px;background:#101a2aee;box-shadow:0 5px 24px #0009,0 0 14px '+tone+'44;color:#f5faff;font:700 10px/1.2 system-ui,sans-serif;letter-spacing:1.1px">'+label+'</span>';
  const style=
    'all:initial!important;position:fixed!important;top:0!important;left:0!important;z-index:2147483647!important;'+
    'width:29px!important;height:37px!important;pointer-events:none!important;user-select:none!important;opacity:1!important;'+
    'transition:transform .18s cubic-bezier(.2,.85,.22,1)!important;'+
    'transform:translate3d('+Number(x)+'px,'+Number(y)+'px,0) scale('+(active?'.83':'1')+')!important;';
  return '(()=>{const id="forgelink-ghost-cursor";let e=document.getElementById(id);'+
    'if(!e){e=document.createElement("div");e.id=id;e.setAttribute("aria-hidden","true");'+
    'e.innerHTML='+JSON.stringify(markup)+';(document.documentElement||document.body).appendChild(e);}'+
    'e.style.cssText='+JSON.stringify(style)+';})()';
}
export function createIsolatedBrowserRuntime({BrowserWindow,userData,clock=()=>Date.now(),dnsCheck=requirePublicDns,listenPort=CONTROL_PORT}={}){
  if(typeof BrowserWindow!=='function'||!userData)throw Error('Electron BrowserWindow and user data directory required.');
  const sessions=new Map();
  const configFile=path.join(userData,'desktop-config.json');
  const tripFile=path.join(userData,'safety-state.json');
  const controlFile=path.join(userData,'agent-browser-control.json');
  let server=null,token=null,reaper=null,ready=false,port=listenPort;
  const readJson=async(file)=>{try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return {};}};
  async function authorized(){
    const cfg=await readJson(configFile);
    const safety=await readJson(tripFile);
    assertAgentEnabled(cfg,safety);
  }
  const publicSession=s=>({sessionId:s.id,provider:s.provider,url:s.url,title:s.window.isDestroyed()?'':s.window.getTitle().slice(0,140),width:s.width,height:s.height,cursor:{...s.cursor},visible:!s.window.isDestroyed()&&s.window.isVisible(),lastActiveAt:new Date(s.at).toISOString(),scope:'isolated-electron-browser'});
  const status=async()=>({online:ready,enabled:(await readJson(configFile)).browserAgentEnabled===true,headless:(await readJson(configFile)).automationMode==='headless',physicalCursorAffected:false,maxSessions:MAX_SESSIONS,idleMinutes:15,sessions:[...sessions.values()].filter(s=>!s.window.isDestroyed()).map(publicSession)});
  function remove(id){
    const s=sessions.get(id);
    if(!s)return false;
    sessions.delete(id);
    for(const popup of s.popups||[])try{if(!popup.isDestroyed())popup.destroy();}catch{}
    try{if(s.window.webContents.debugger.isAttached())s.window.webContents.debugger.detach();}catch{}
    try{if(!s.window.isDestroyed())s.window.destroy();}catch{}
    return true;
  }
  function closeAll(){for(const id of [...sessions.keys()])remove(id);}
  function session(id){
    const s=sessions.get(id);
    if(!s||s.window.isDestroyed())throw Error('Session not found; create a new isolated browser.');
    if(clock()-s.at>IDLE_TIMEOUT){remove(id);throw Error('Isolated browser expired after 15 minutes of inactivity.');}
    if(s.window.isVisible())throw Error('The owner is using this browser window. Browser automation resumes once they hide it.');
    s.at=clock();
    return s;
  }
  async function paint(s,active=false){
    if(s.window.isDestroyed())return;
    await s.window.webContents.executeJavaScript(cursorJs(s.cursor.x,s.cursor.y,active,s.provider),true).catch(()=>{});
  }
  async function send(s,method,input){
    const dbg=s.window.webContents.debugger;
    if(!dbg.isAttached())dbg.attach('1.3');
    return dbg.sendCommand(method,input||{});
  }
  async function secureDestination(value,{resource=false,ownerLogin=false}={}){
    const url=validateAgentUrl(value,{resource,ownerLogin});
    await dnsCheck(url);
    return url;
  }
  async function open({provider='browser',url,width=1280,height=800,reuseExisting=true}={}){
    if(!Object.hasOwn(PROVIDERS,provider))throw Error('Provider must be chatgpt, gemini or browser.');
    if(reuseExisting===true&&provider!=='browser'&&!url){
      const existing=[...sessions.values()].find(s=>s.provider===provider&&!s.window.isDestroyed());
      if(existing)return publicSession(existing);
    }
    if(sessions.size>=MAX_SESSIONS)throw Error('Three isolated browsers already active. Close a session first.');
    const size=requireViewport(width,height);
    const location=await secureDestination(url||PROVIDERS[provider]);
    const id=crypto.randomUUID();
    const window=new BrowserWindow({
      width:size.width,height:size.height,show:false,frame:true,title:'ForgeLink • Isolated '+provider+' workspace',backgroundColor:'#111827',
      webPreferences:{offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,spellcheck:false,backgroundThrottling:false,
        partition:provider==='browser'?'forgelink-agent-'+id:'persist:forgelink-isolated-'+provider}
    });
    const s={id,provider,window,width:size.width,height:size.height,url:'about:blank',at:clock(),cursor:{x:Math.floor(size.width/2),y:Math.floor(size.height/2)},ownerLoginUntil:0,ownerLoginRequired:false,popups:new Set()};
    sessions.set(id,s);
    window.on('closed',()=>{sessions.delete(id);});
    window.webContents.setWindowOpenHandler(({url:popupUrl})=>{
      if(!window.isVisible()||clock()>s.ownerLoginUntil)return {action:'deny'};
      try{validateAgentUrl(popupUrl,{ownerLogin:true});}catch{return {action:'deny'};}
      return {action:'allow',overrideBrowserWindowOptions:{show:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,partition:provider==='browser'?'forgelink-agent-'+id:'persist:forgelink-isolated-'+provider}}};
    });
    window.webContents.on('did-create-window',child=>{s.popups.add(child);child.on('closed',()=>s.popups.delete(child));});
    window.webContents.on('will-navigate',(event,target)=>{
      try{validateAgentUrl(target,{ownerLogin:window.isVisible()&&clock()<s.ownerLoginUntil});}
      catch{event.preventDefault();}
    });
    const updateLocation=(_event,target)=>{try{s.url=validateAgentUrl(target,{ownerLogin:window.isVisible()&&clock()<s.ownerLoginUntil});}catch{s.url='blocked-navigation';}};
    window.webContents.on('did-navigate',updateLocation);
    window.webContents.on('did-navigate-in-page',updateLocation);
    window.webContents.on('did-finish-load',()=>{void paint(s);});
    window.webContents.session.setPermissionRequestHandler((_w,_p,callback)=>callback(false));
    window.webContents.session.setPermissionCheckHandler(()=>false);
    window.webContents.session.on('will-download',event=>event.preventDefault());
    window.webContents.session.webRequest.onBeforeRequest((details,callback)=>{
      const finish=o=>{try{callback(o);}catch{}};
      try{
        const uri=new URL(details.url);
        if(ALLOW_INTERNAL_RESOURCE.has(uri.protocol))return finish({});
        if(uri.protocol==='wss:'){
          const equivalent='https:'+details.url.slice(4);
          const dest=validateAgentUrl(equivalent,{resource:true});
          void dnsCheck(dest).then(()=>finish({}),()=>finish({cancel:true}));
          return;
        }
        const ownerLogin=window.isVisible()&&clock()<s.ownerLoginUntil;
        const address=validateAgentUrl(details.url,{resource:details.resourceType!=='mainFrame',ownerLogin});
        void dnsCheck(address).then(()=>finish({}),()=>finish({cancel:true}));
      }catch{finish({cancel:true});}
    });
    try{
      await window.loadURL(location);
      s.url=location;
      await send(s,'Page.enable');
      await paint(s);
      return publicSession(s);
    }catch(error){
      if(['chatgpt','gemini'].includes(provider)&&/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/i.test(String(error?.message||''))){
        s.ownerLoginRequired=true;
        return {...publicSession(s),ownerSignInRequired:true};
      }
      remove(id);throw error;
    }
  }
  async function navigate({sessionId,url}){
    const s=session(sessionId);
    const dest=await secureDestination(url);
    await s.window.loadURL(dest);
    s.url=dest;
    await paint(s);
    return publicSession(s);
  }
  async function move({sessionId,x,y}){
    const s=session(sessionId);
    s.cursor=requireCoordinates(x,y,s.width,s.height);
    await send(s,'Input.dispatchMouseEvent',{type:'mouseMoved',...s.cursor});
    await paint(s);
    return {sessionId,cursor:s.cursor};
  }
  async function click({sessionId,x,y,button='left'}){
    const s=session(sessionId);
    if(!['left','right'].includes(button))throw Error('Only left and right clicks are supported.');
    const p=requireCoordinates(x??s.cursor.x,y??s.cursor.y,s.width,s.height);
    const probe='(()=>{const e=document.elementFromPoint('+p.x+','+p.y+');const t=e?.closest("button,input,a,[role=button],[type=submit]")||e;return {tag:t?.tagName||"",type:t?.getAttribute("type")||"",text:(t?.innerText||t?.getAttribute("aria-label")||t?.getAttribute("value")||"").slice(0,300),href:t?.getAttribute("href")||"",autocomplete:t?.getAttribute("autocomplete")||""};})()';
    const element=await s.window.webContents.executeJavaScript(probe,true);
    assertClickTarget(element,s.url);
    s.cursor=p;
    await send(s,'Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y});
    await paint(s,true);
    await send(s,'Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button,clickCount:1});
    await send(s,'Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y,button,clickCount:1});
    await paint(s);
    return {sessionId,clicked:true,cursor:p};
  }
  async function type({sessionId,text}){
    const s=session(sessionId);
    const safe=requireText(text);
    const probe='(()=>{const e=document.activeElement;return {tag:e?.tagName||"",type:e?.getAttribute("type")||"",autocomplete:e?.getAttribute("autocomplete")||"",contentEditable:!!e?.isContentEditable,disabled:!!e?.disabled,readOnly:!!e?.readOnly};})()';
    assertEditor(await s.window.webContents.executeJavaScript(probe,true));
    await send(s,'Input.insertText',{text:safe});
    return {sessionId,insertedCharacters:safe.length};
  }
  async function key({sessionId,key}){
    const s=session(sessionId);
    const code=requireKey(key);
    if(key==='Enter'){
      const probe='(()=>{const e=document.activeElement;const form=e?.closest("form");const t=e?.matches("button,a,[role=button],[type=submit]")?e:(form?.querySelector("button[type=submit],input[type=submit],button:not([type])")||e);return {tag:t?.tagName||"",type:t?.getAttribute("type")||"",text:(t?.innerText||t?.getAttribute("aria-label")||t?.getAttribute("value")||"").slice(0,300),href:t?.getAttribute("href")||form?.getAttribute("action")||"",autocomplete:t?.getAttribute("autocomplete")||""};})()';
      assertClickTarget(await s.window.webContents.executeJavaScript(probe,true),s.url);
    }
    await send(s,'Input.dispatchKeyEvent',{type:'keyDown',...code});
    await send(s,'Input.dispatchKeyEvent',{type:'keyUp',...code});
    return {sessionId,key};
  }
  async function scroll({sessionId,x,y,deltaY}){
    const s=session(sessionId);
    const p=requireCoordinates(x??s.cursor.x,y??s.cursor.y,s.width,s.height);
    const amount=Number(deltaY);
    if(!Number.isInteger(amount)||!amount||Math.abs(amount)>1500)throw Error('Scroll must be a non-zero integer from -1500 to +1500.');
    await send(s,'Input.dispatchMouseEvent',{type:'mouseWheel',x:p.x,y:p.y,deltaX:0,deltaY:amount});
    s.cursor=p;
    await paint(s);
    return {sessionId,deltaY:amount,cursor:p};
  }
  async function inspect({sessionId,limit=48}){
    const s=session(sessionId);
    const count=Number(limit);
    if(!Number.isInteger(count)||count<1||count>80)throw Error('Inspect limit must be 1–80.');
    const script='(()=>{const results=[];const nodes=document.querySelectorAll("a[href],button,input,textarea,select,[role=button],[role=textbox],[contenteditable=true]");'+
      'for(const e of nodes){if(results.length>='+count+'||results.length+500<nodes.length&&results.length>='+count+')break;'+
      'const type=(e.getAttribute("type")||"").toLowerCase(),autocomplete=(e.getAttribute("autocomplete")||"").toLowerCase(),name=(e.getAttribute("name")||"").toLowerCase();'+
      'if(/^(password|file|hidden|email|tel|number|date|time)$/.test(type)||/(password|cc-number|cc-csc|one-time-code)/.test(autocomplete)||/(password|secret|token|otp|credit.card|card.number)/.test(name))continue;'+
      'if(e.closest("[aria-hidden=true]"))continue;const r=e.getBoundingClientRect();const st=getComputedStyle(e);'+
      'const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);'+
      'if(!r.width||!r.height||x<0||y<0||x>=innerWidth||y>=innerHeight||st.display==="none"||st.visibility==="hidden"||st.opacity==="0")continue;'+
      'const editor=e.matches("input,textarea,[contenteditable=true],[role=textbox]");'+
      'const label=(e.getAttribute("aria-label")||e.getAttribute("aria-placeholder")||e.getAttribute("data-placeholder")||e.getAttribute("placeholder")||e.getAttribute("title")||(editor?"":e.innerText||"")||"").trim().slice(0,120);'+
      'results.push({index:results.length,tag:e.tagName,role:e.getAttribute("role")||"",label,editor,disabled:!!e.disabled||e.getAttribute("aria-disabled")==="true",x,y,width:Math.round(r.width),height:Math.round(r.height)});'+
      '}return results;})()';
    const elements=await s.window.webContents.executeJavaScript(script,true);
    if(!Array.isArray(elements)||elements.length>count)throw Error('Browser element inspection failed.');
    return {sessionId,url:s.url,width:s.width,height:s.height,elements};
  }

  function requireProvider(s){
    const allowed={chatgpt:'chatgpt.com',gemini:'gemini.google.com'};
    const host=allowed[s.provider];
    if(!host||new URL(s.url).hostname!==host)throw Error('Provider-specific automation only works on the original ChatGPT or Gemini site.');
    return host;
  }
  function editorScore(s,e){
    if(!e?.editor||e.disabled)return -1;
    const label=String(e.label||'').toLowerCase();
    if(s.provider==='chatgpt')return /chat with chatgpt|ask anything|message chatgpt|message to chatgpt|send a message|prompt chatgpt/.test(label)?10:-1;
    if(s.provider==='gemini')return /enter a prompt for gemini|ask gemini|prompt for gemini|type a prompt/.test(label)?10:-1;
    return -1;
  }
  async function workspace({sessionId}){
    const s=session(sessionId);
    requireProvider(s);
    const {elements}=await inspect({sessionId,limit:80});
    const editors=elements.filter(e=>editorScore(s,e)>0).sort((a,b)=>editorScore(s,b)-editorScore(s,a));
    const signInControlsVisible=elements.some(e=>!e.disabled&&/\b(?:log in|sign in|sign up)\b/i.test(e.label||''));
    const editor=editors[0];
    return {sessionId,provider:s.provider,url:s.url,title:s.window.getTitle().slice(0,140),
      signInControlsVisible,ownerSignInSuggested:signInControlsVisible,readyForDraft:!!editor,
      editor:editor?{x:editor.x,y:editor.y,tag:editor.tag,label:editor.label}:null,
      responseReadingSupported:true,physicalCursorAffected:false};
  }
  async function clickLabel({sessionId,label,exact=true,occurrence}){
    const s=session(sessionId);
    const value=String(label||'').trim();
    if(!value||value.length>120)throw Error('Provide an interactive element label of 1–120 characters.');
    if(typeof exact!=='boolean')throw Error('exact must be a boolean.');
    const choices=(await inspect({sessionId,limit:80})).elements.filter(e=>!e.disabled&&
      (exact?String(e.label||'').toLowerCase()===value.toLowerCase():String(e.label||'').toLowerCase().includes(value.toLowerCase())));
    if(!choices.length)throw Error('No visible, enabled interactive element matches the requested label.');
    if(occurrence===undefined&&choices.length!==1)throw Error('Multiple matching elements; specify occurrence after inspecting the page.');
    const index=occurrence===undefined?0:Number(occurrence);
    if(!Number.isInteger(index)||index<0||index>=choices.length)throw Error('occurrence must select a matching element.');
    const chosen=choices[index];
    const clicked=await click({sessionId,x:chosen.x,y:chosen.y});
    return {...clicked,label:chosen.label,matched:choices.length};
  }
  function editorStateJs(x,y){
    return '(()=>{const e=document.elementFromPoint('+x+','+y+');const t=e?.closest("textarea,input,[contenteditable=true],[role=textbox]");'+
      'const value=typeof t?.value==="string"?t.value:(t?.innerText||"");return {tag:t?.tagName||"",type:t?.getAttribute("type")||"",autocomplete:t?.getAttribute("autocomplete")||"",'+
      'contentEditable:!!t?.isContentEditable,disabled:!!t?.disabled,readOnly:!!t?.readOnly,draftLength:value.length};})()';
  }
  async function compose({sessionId,text,submit=false}){
    const s=session(sessionId);
    requireProvider(s);
    const safe=requireText(text);
    if(typeof submit!=='boolean')throw Error('submit must be an explicit boolean; drafts are the default.');
    const state=await workspace({sessionId});
    if(!state.editor)throw Error('No trustworthy provider prompt editor found. Use owner sign-in or inspect the page; do not type into a guessed field.');
    const {x,y}=state.editor;
    const before=await s.window.webContents.executeJavaScript(editorStateJs(x,y),true);
    assertEditor(before);
    if(before.draftLength!==0)throw Error('The editor already contains a draft. ForgeLink will not overwrite it.');
    await click({sessionId,x,y});
    await type({sessionId,text:safe});
    const after=await s.window.webContents.executeJavaScript(editorStateJs(x,y),true);
    const draftVerified=Number(after?.draftLength)>=safe.length;
    if(!submit)return {sessionId,provider:s.provider,drafted:true,submitted:false,characters:safe.length,draftVerified,requiresOwnerSignIn:state.ownerSignInSuggested};
    if(state.ownerSignInSuggested)throw Error('Draft created, but provider sign-in controls are visible. Sign in through the owner browser before sending.');
    const sendElements=(await inspect({sessionId,limit:80})).elements.filter(e=>!e.disabled&&e.tag==='BUTTON'&&/^(?:send|send message|send prompt|submit prompt|send to gemini)$/i.test(String(e.label||'').trim()));
    if(sendElements.length!==1)return {sessionId,provider:s.provider,drafted:true,submitted:false,characters:safe.length,draftVerified,requiresManualSubmission:true,reason:'No unique enabled send button was found; the draft has been preserved.'};
    const clicked=await click({sessionId,x:sendElements[0].x,y:sendElements[0].y});
    return {sessionId,provider:s.provider,drafted:true,submitted:true,deliveryVerified:false,characters:safe.length,draftVerified,sendButton:sendElements[0].label,cursor:clicked.cursor};
  }
  async function readResponse({sessionId,limit=1}){
    const s=session(sessionId);
    requireProvider(s);
    const count=Number(limit);
    if(!Number.isInteger(count)||count<1||count>3)throw Error('Response limit must be 1–3.');
    const selectors=s.provider==='chatgpt'
      ?['[data-message-author-role="assistant"]','[data-testid="conversation-turn-assistant"]']
      :['model-response message-content','.model-response-text','message-content','.response-container .markdown'];
    const script='(()=>{let elements=[];for(const selector of '+JSON.stringify(selectors)+'){'+
      'const found=[...document.querySelectorAll(selector)].filter(e=>{const r=e.getBoundingClientRect(),style=getComputedStyle(e);return r.height>0&&style.display!=="none"&&style.visibility!=="hidden";});'+
      'if(found.length){elements=found;break;}}'+
      'const messages=elements.slice(-'+count+').map(e=>(e.innerText||"").trim().slice(0,7000)).filter(Boolean);'+
      'const generating=[...document.querySelectorAll("button")].some(e=>/^(stop generating|stop response)$/i.test(e.getAttribute("aria-label")||e.innerText||""));'+
      'return {messages,generating};})()';
    const result=await s.window.webContents.executeJavaScript(script,true);
    if(!result||!Array.isArray(result.messages)||result.messages.length>count||result.messages.some(m=>typeof m!=='string'||m.length>7000))throw Error('Provider response inspection returned invalid data.');
    return {sessionId,provider:s.provider,url:s.url,responses:result.messages.map(text=>({text,length:text.length})),
      generating:result.generating===true,status:result.messages.length?'available':'not_detected',readOnly:true};
  }
  async function snapshot({sessionId}){
    const s=session(sessionId);
    await paint(s);
    const bytes=s.window.webContents.capturePage ? (await s.window.webContents.capturePage()).toPNG():Buffer.alloc(0);
    if(bytes.length<1||bytes.length>MAX_CAPTURE)throw Error('Browser screenshot unavailable or larger than 7 MiB.');
    return {sessionId,provider:s.provider,url:s.url,width:s.width,height:s.height,cursor:s.cursor,mimeType:'image/png',data:bytes.toString('base64')};
  }
  async function owner({action,sessionId}){
    if(action==='reveal'){
      const s=sessions.get(sessionId);if(!s||s.window.isDestroyed())throw Error('Session not found.');
      s.ownerLoginUntil=clock()+5*60*1000;
      s.window.show();s.window.focus();
      if(s.ownerLoginRequired){
        try{await s.window.loadURL(PROVIDERS[s.provider]);s.ownerLoginRequired=false;}catch{}
      }
      return publicSession(s);
    }
    if(action==='hide'){
      const s=sessions.get(sessionId);if(!s||s.window.isDestroyed())throw Error('Session not found.');
      validateAgentUrl(s.window.webContents.getURL());
      for(const popup of s.popups||[])try{if(!popup.isDestroyed())popup.close();}catch{}
      s.window.hide();s.ownerLoginUntil=0;
      return publicSession(s);
    }
    if(action==='close_all'){closeAll();return status();}
    throw Error('Unsupported local browser action.');
  }
  async function run(action,input={}){
    if(action==='status')return status();
    if(action==='close_all'){closeAll();return status();}
    await authorized();
    const methods={open,navigate,move,click,type,key,scroll,snapshot,inspect,workspace,click_label:clickLabel,compose,read_response:readResponse,close:async({sessionId})=>({sessionId,closed:remove(sessionId)})};
    if(!Object.hasOwn(methods,action))throw Error('Unknown isolated browser action.');
    return methods[action](input);
  }
  async function start(){
    if(ready)return status();
    token=crypto.randomBytes(32).toString('hex');
    server=http.createServer(async(req,res)=>{
      const reply=(code,obj)=>{if(res.headersSent)return;res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(obj));};
      if(!['127.0.0.1','::ffff:127.0.0.1','::1'].includes(req.socket.remoteAddress))return reply(403,{ok:false,error:'Localhost only.'});
      if(req.headers.origin||req.headers.referer)return reply(403,{ok:false,error:'Browser-origin commands are not accepted.'});
      const supplied=String(req.headers['x-forgelink-browser-token']||'');
      if(supplied.length!==token.length||!crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))return reply(401,{ok:false,error:'Browser bridge token required.'});
      if(req.method!=='POST'||req.url!=='/command')return reply(404,{ok:false,error:'Unknown command.'});
      let raw='',size=0;
      try{
        for await(const chunk of req){size+=chunk.length;if(size>MAX_PAYLOAD)throw Error('Payload too large.');raw+=chunk.toString('utf8');}
        const {action,input}=JSON.parse(raw);
        const result=await run(action,input||{});
        reply(200,{ok:true,result});
      }catch(error){reply(400,{ok:false,error:String(error?.message||'Browser failure').slice(0,500)});}
    });
    try{
      await new Promise((ok,bad)=>{server.once('error',bad);server.listen(port,'127.0.0.1',ok);});
      ready=true;
      port=server.address().port;
      const tmp=controlFile+'.tmp-'+process.pid;
      await fs.writeFile(tmp,JSON.stringify({version:1,port,token,pid:process.pid}),{mode:0o600});
      await fs.rename(tmp,controlFile);
      reaper=setInterval(()=>{for(const s of [...sessions.values()])if(clock()-s.at>IDLE_TIMEOUT)remove(s.id);},30000);
      reaper.unref?.();
      return status();
    }catch(error){if(server)try{server.close();}catch{};server=null;ready=false;throw error;}
  }
  async function stop(){
    if(reaper)clearInterval(reaper);
    reaper=null;closeAll();
    if(server)await new Promise(ok=>server.close(ok));
    server=null;ready=false;token=null;
    await fs.rm(controlFile,{force:true}).catch(()=>{});
  }
  return {start,stop,run,owner,status,closeAll};
}
