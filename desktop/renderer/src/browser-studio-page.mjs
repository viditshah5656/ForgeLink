import './browser-studio.css';

export function renderBrowserStudio(state,{esc,providerLogo}){
 const s=state.browserAgent||{},enabled=s.enabled===true,online=s.online===true,items=Array.isArray(s.sessions)?s.sessions:[],active=items.find(x=>x.sessionId===state.browserImageSession);
 const cards=items.length?items.map(x=>{
  const id=esc(x.sessionId),owner=!!x.visible,pid=x.provider==='chatgpt'?'openai-chatgpt':x.provider==='gemini'?'google-gemini':'other';
  return '<article class="ba-session"><div class="ba-provider">'+providerLogo(pid)+'</div><div class="ba-session-copy"><div class="ba-session-head"><strong>'+esc(x.provider==='chatgpt'?'ChatGPT':x.provider==='gemini'?'Gemini':'Browser')+'</strong><span class="ba-label '+(owner?'owner':'active')+'">'+(owner?'Owner controls open':'Private AI session')+'</span></div><div class="ba-url">'+esc(x.url||'Not navigated')+'</div><div class="ba-detail"><span>'+esc(x.width)+' × '+esc(x.height)+'</span><span>Ghost cursor '+esc(x.cursor?.x??0)+', '+esc(x.cursor?.y??0)+'</span><span>'+id.slice(0,8)+'</span></div><div class="ba-actions"><button class="ghost" data-ba-action="'+(owner?'hide':'reveal')+'" data-ba-session="'+id+'">'+(owner?'Return to AI':'Open for private sign-in')+'</button><button class="ghost" data-ba-action="snapshot" data-ba-session="'+id+'">Capture preview</button><button class="ghost danger" data-ba-action="close" data-ba-session="'+id+'">Close</button></div></div></article>';
 }).join(''):'<div class="ba-empty"><div class="ba-small-orb"></div><strong>No browser agents are running</strong><p>When ChatGPT or Gemini opens an isolated browser using an MCP tool, its session will appear here.</p></div>';
 return '<div class="ba-hero"><div class="ba-intro"><div class="ba-eyebrow"><i></i> ISOLATED VISUAL AUTOMATION</div><h2>AI Browser Studio<span>.</span></h2><p>ChatGPT and Gemini can observe and interact with their own secure browsers. Every AI cursor is luminous and independent. Your physical mouse and keyboard remain yours.</p><div class="ba-primary-action"><span class="ba-status '+(online&&enabled?'ready':online?'idle':'offline')+'">'+(online?enabled?'ACTIVE':'LOCKED':'ENGINE OFFLINE')+'</span><button id="ba-toggle" '+(!online||state.browserAgentWorking?'disabled':'')+'>'+(state.browserAgentWorking?'Updating…':enabled?'Disable AI browsers':'Enable isolated AI browsers')+'</button></div><small>Owner-gated · Independent Chromium sessions · 15-minute idle timeout</small></div><div class="ba-orbits" aria-hidden="true"><div class="ba-orbit one"></div><div class="ba-orbit two"></div><div class="ba-orbit three"></div><div class="ba-cursor"><svg viewBox="0 0 56 70"><path d="M5 4l5 53 13-15 10 23 11-5-12-23 18 0Z" fill="#c8dfff" stroke="#f0f8ff" stroke-width="2.5" stroke-linejoin="round"/></svg></div><small>VIRTUAL POINTER · SEPARATE FROM WINDOWS</small></div></div>'+
 '<div class="ba-stats"><div><small>Isolation</small><strong>Sandboxed</strong><span>Electron Chromium</span></div><div><small>Sessions</small><strong>'+items.length+' / '+esc(s.maxSessions||3)+'</strong><span>Private browser contexts</span></div><div><small>Real cursor</small><strong>Untouched</strong><span>Zero Windows injection</span></div><div><small>Automation</small><strong>'+esc((state.automationMode||'off').toUpperCase())+'</strong><span>Owner controlled</span></div></div>'+
 '<section class="ba-panel"><div class="ba-heading"><div><small>LIVE WORKSPACES</small><h3>Agent browser sessions</h3><p>Show a session only when you need to sign in. The AI cannot click or type while its window is visible to you.</p></div><div><button class="ghost" id="ba-refresh">Refresh</button><button class="ghost danger" id="ba-close-all" '+(items.length?'':'disabled')+'>Close all</button></div></div><div class="ba-sessions">'+cards+'</div></section>'+
 (active&&state.browserImage?'<section class="ba-panel"><div class="ba-heading"><h3>Private preview · '+esc(active.provider)+'</h3><button class="ghost" id="ba-clear-preview">Clear preview</button></div><img class="ba-preview" src="'+state.browserImage+'" alt="User-requested isolated browser screenshot with ghost cursor"></section>':'')+
 '<div class="ba-bottom"><section class="ba-panel"><small>MODEL WORKFLOW</small><h3>Observe → Locate → Draft → Review → Send</h3><p>Shared provider-neutral MCP commands: <code>browser_agent_open</code>, <code>browser_agent_observe</code>, <code>browser_agent_workspace</code>, <code>browser_agent_click_label</code>, <code>browser_agent_compose</code> (draft by default), <code>browser_agent_read_response</code>, <code>browser_agent_scroll</code>, and <code>browser_agent_close</code>. Sign in yourself through Open for private sign-in, then Return to AI. Sending requires an explicit user request.</p></section><section class="ba-panel"><small>SAFETY GATES</small><h3>Control stays with you</h3><p>Approval is local and off by default. Private-network access, credential-field typing, risky checkout actions, operating-system input injection and downloads are blocked. Stop everything instantly from this page.</p>'+(s.error?'<p class="ba-error">'+esc(s.error)+'</p>':'')+'</section></div>';
}

export function bindBrowserStudio(state,{bridge,toast,refresh,renderContent}){
 const toggle=document.querySelector('#ba-toggle');
 if(toggle)toggle.onclick=async()=>{
  if(state.browserAgentWorking)return;
  const next=!(state.browserAgent?.enabled===true);
  if(next&&!window.confirm('Allow connected ChatGPT and Gemini models to open isolated web browsers? Your real Windows cursor stays untouched.'))return;
  state.browserAgentWorking=true;renderContent();
  try{const r=await bridge.setBrowserAgentEnabled(next);if(!r?.ok)throw Error(r?.error||'Unable to change browser automation.');state.browserAgent=r.status;state.browserImage=null;state.browserImageSession=null;await refresh();toast(next?'Isolated AI Browsers enabled.':'AI Browser disabled; sessions terminated.');}
  catch(e){toast(e.message,true)}
  finally{state.browserAgentWorking=false;renderContent()}
 };
 const reload=document.querySelector('#ba-refresh');if(reload)reload.onclick=()=>refresh();
 const clear=document.querySelector('#ba-clear-preview');if(clear)clear.onclick=()=>{state.browserImage=null;state.browserImageSession=null;renderContent()};
 const stop=document.querySelector('#ba-close-all');
 if(stop)stop.onclick=async()=>{
  if(!window.confirm('Immediately close all isolated AI browser sessions? Unsaved work may be lost.'))return;
  try{const r=await bridge.browserAgentOwnerAction({action:'close_all'});if(!r?.ok)throw Error(r?.error);state.browserImage=null;state.browserImageSession=null;await refresh();toast('All isolated AI browser sessions closed.');}catch(e){toast(e.message,true)}
 };
 document.querySelectorAll('[data-ba-action]').forEach(button=>{button.onclick=async()=>{
  const action=button.dataset.baAction,sessionId=button.dataset.baSession;
  try{
   const r=await bridge.browserAgentOwnerAction({action,sessionId});
   if(!r?.ok)throw Error(r?.error||'Browser action failed.');
   if(action==='snapshot'){if(!r.result?.data)throw Error('Empty screenshot.');state.browserImage='data:image/png;base64,'+r.result.data;state.browserImageSession=sessionId;}
   if(action==='close'&&state.browserImageSession===sessionId){state.browserImage=null;state.browserImageSession=null;}
   await refresh();if(action!=='snapshot')toast(action==='reveal'?'Private browser opened for owner sign-in.':action==='hide'?'Browser handed back to AI.':'Browser session closed.');
  }catch(e){toast(e.message,true)}
 }});
}
