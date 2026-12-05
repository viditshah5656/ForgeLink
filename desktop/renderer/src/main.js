import './style.css';
import { renderBrowserStudio, bindBrowserStudio } from './browser-studio-page.mjs';
import { CONNECTOR_PLATFORMS, LOCAL_MCP_ENDPOINT as PRODUCTION_MCP_ENDPOINT, QUICK_PUBLIC_COMMAND, buildConnectorProfile, normalizeMcpEndpoint } from '../../connector-catalog.mjs';
const LOCAL_MCP_ENDPOINT = import.meta.env.DEV ? 'http://127.0.0.1:25024/mcp' : PRODUCTION_MCP_ENDPOINT;

function createReadOnlyDashboardBridge(){
  var unavailable=function(){return Promise.reject(new Error('ForgeLink desktop controls are unavailable in this renderer session. The dashboard remains available in read-only mode.'))};
  return {
    getState:function(){return Promise.resolve(null)},
    localControlToken:function(){return Promise.resolve(null)},
    onStatus:function(){return function(){}},
    chooseFolders:unavailable,
    deleteConnection:unavailable,
    resetSafety:unavailable,
    saveConnection:unavailable,
    saveSharedConfiguration:unavailable,
    setAutomationMode:unavailable,
    browserAgentStatus:unavailable,
    setBrowserAgentEnabled:unavailable,
    browserAgentOwnerAction:unavailable,
    setConnectionEnabled:unavailable,
    setHeadlessBackground:unavailable,
    setLaunchAtLogin:unavailable,
    setLocalSecurityMaintenance:unavailable,
    universalConnectorStatus:unavailable,
    universalConnectorStart:unavailable,
    universalConnectorStop:unavailable,
    universalConnectorCredentials:unavailable,
    universalConnectorSettings:unavailable,
    setUniversalConnectorSettings:unavailable,
    setUniversalConnectorAutoStart:unavailable,
    start:unavailable,
    stop:unavailable,
    tripSafety:unavailable,
    windowAction:unavailable,
  };
}

const bridge = window.localFiles || createReadOnlyDashboardBridge();
const app = document.querySelector('#app');
const API = `http://127.0.0.1:${import.meta.env.DEV ? 25025 : 24025}/dashboard/api`;

const NAV = [
  ['overview','Overview','home'],['access','Access & Security','shield'],['tools','Tool Control','grid'],
  ['system','System Control','monitor'],['browser-agent','AI Browser Studio','monitor'],['terminal','Terminal','terminal'],['workspace','Workspace','folder'],['connectors','AI Connectors','link'],['agents','Agent Runtime','agents'],['goals','AI Mesh','link'],
  ['events','Live Events','activity'],['logs','Logs & Diagnostics','file'],['safety','Safety','shield'],['settings','System Settings','settings']
];



function icon(name){
  var paths={
    home:'<path d="M3.5 10.8 12 4l8.5 6.8"/><path d="M5.5 9.7V20h13V9.7"/><path d="M9.5 20v-6h5v6"/>',
    shield:'<path d="M12 3 5 6v5c0 4.6 2.8 8.2 7 10 4.2-1.8 7-5.4 7-10V6l-7-3Z"/><path d="m9.5 12 1.7 1.7 3.5-3.8"/>',
    grid:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
    monitor:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    terminal:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
    folder:'<path d="M3 7.5h7l2-2h9v13.5H3z"/>',
    agents:'<circle cx="9" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M3.5 20c.4-3.7 2.3-5.5 5.5-5.5s5.1 1.8 5.5 5.5M14.5 15.5c3.6-.5 5.7 1 6 4.5"/>',
    activity:'<path d="M3 12h4l2.2-5 4.2 10 2.2-5H21"/>',
    file:'<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="M19 12a7.8 7.8 0 0 0-.1-1l2-1.5-2-3.4-2.5 1a8.4 8.4 0 0 0-1.8-1L14.3 3h-4.1L9.7 6a8.4 8.4 0 0 0-1.8 1L5.4 6l-2 3.4 2 1.5a7.8 7.8 0 0 0 0 2l-2 1.5 2 3.4 2.5-1a8.4 8.4 0 0 0 1.8 1l.5 3h4.1l.5-3a8.4 8.4 0 0 0 1.8-1l2.5 1 2-3.4-2-1.5a7.8 7.8 0 0 0 .1-1Z"/>',
    refresh:'<path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 1-2-5"/>',
    minimize:'<path d="M5 12h14"/>',
    maximize:'<rect x="5" y="5" width="14" height="14" rx="1"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    check:'<path d="m6.5 12.5 3.4 3.4 7.6-8"/>',
    link:'<path d="M10.4 13.6 8.8 15.2a3.5 3.5 0 0 1-5-5l3-3a3.5 3.5 0 0 1 5 0"/><path d="m13.6 10.4 1.6-1.6a3.5 3.5 0 1 1 5 5l-3 3a3.5 3.5 0 0 1-5 0"/><path d="m9 15 6-6"/>',
    cube:'<path d="m12 3 7.5 4.3v9.4L12 21l-7.5-4.3V7.3z"/><path d="m4.8 7.5 7.2 4.2 7.2-4.2M12 11.7V21"/>',
    database:'<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
    clock:'<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
    pulse:'<path d="M3 12h4l2-6 4 12 2.5-6H21"/>',
    list:'<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
    lightning:'<path d="m13 2-8 11h6l-1 9 9-12h-6z"/>',
    cpu:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M12 2v3M15 2v3M9 19v3M12 19v3M15 19v3M2 9h3M2 12h3M2 15h3M19 9h3M19 12h3M19 15h3"/>',
    memory:'<rect x="4" y="7" width="16" height="10" rx="2"/><path d="M8 10v4M11 10v4M14 10v4M17 10v4M7 4v3M10 4v3M13 4v3M16 4v3M7 17v3M10 17v3M13 17v3M16 17v3"/>',
    id:'<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'
  };
  return '<svg viewBox="0 0 24 24" aria-hidden="true">'+(paths[name]||paths.grid)+'</svg>';
}

function platformToProviderId(id){
  var key=String(id||'').toLowerCase();
  if(key==='google-gemini'||key==='gemini-web'||key==='gemini-cli')return 'google-gemini';
  if(key==='openai-chatgpt'||key==='chatgpt'||key==='codex-cli')return 'openai-chatgpt';
  if(key==='anthropic-claude'||key==='claude'||key==='claude-code')return 'anthropic-claude';
  if(key==='cursor')return 'cursor';
  if(key==='vscode')return 'vscode';
  if(key==='windsurf')return 'windsurf';
  if(key==='cline')return 'cline';
  return 'other';
}

function providerLogo(id){
  var pid=platformToProviderId(id);
  if(pid==='google-gemini'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="geminiGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#4285F4"/><stop offset="52%" stop-color="#9B72CB"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><path fill="url(#geminiGrad)" stroke="none" d="M12 2c.5 5.1 4.9 9.5 10 10-5.1.5-9.5 4.9-10 10-.5-5.1-4.9-9.5-10-10C7.1 11.5 11.5 7.1 12 2Z"/></svg>';
  }
  if(pid==='openai-chatgpt'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#10A37F" stroke="none" d="M21.5 10.2a5.4 5.4 0 0 0-.46-4.44 5.5 5.5 0 0 0-5.9-2.64A5.46 5.46 0 0 0 11 1.3a5.5 5.5 0 0 0-5.24 3.8A5.45 5.45 0 0 0 2.1 7.75a5.5 5.5 0 0 0 .68 6.45 5.42 5.42 0 0 0 .46 4.44 5.5 5.5 0 0 0 5.9 2.64 5.46 5.46 0 0 0 4.12 1.82 5.5 5.5 0 0 0 5.24-3.8 5.45 5.45 0 0 0 3.66-2.65 5.5 5.5 0 0 0-.66-6.45ZM13.26 21.4a4.08 4.08 0 0 1-2.62-.95l.13-.07 4.35-2.51a.7.7 0 0 0 .35-.61v-6.14l1.84 1.06a.06.06 0 0 1 .03.05v5.08a4.1 4.1 0 0 1-4.08 4.09ZM4.5 17.65a4.07 4.07 0 0 1-.49-2.74l.13.08 4.35 2.51a.7.7 0 0 0 .7 0l5.32-3.07v2.12a.06.06 0 0 1-.03.05l-4.4 2.54a4.1 4.1 0 0 1-5.58-1.5ZM3.36 8.2A4.08 4.08 0 0 1 5.5 6.4v5.17a.7.7 0 0 0 .35.61l5.3 3.06-1.84 1.06a.06.06 0 0 1-.06 0L4.86 13.76A4.1 4.1 0 0 1 3.36 8.2Zm15.11 3.51-5.31-3.07 1.84-1.06a.06.06 0 0 1 .06 0l4.4 2.54a4.1 4.1 0 0 1-.64 7.4v-5.2a.7.7 0 0 0-.35-.61Zm1.83-2.75-.13-.08-4.35-2.51a.7.7 0 0 0-.7 0l-5.32 3.07V7.32a.06.06 0 0 1 .03-.05l4.4-2.54a4.1 4.1 0 0 1 6.07 4.23Zm-11.5 3.79-1.84-1.06a.06.06 0 0 1-.03-.05V6.56a4.1 4.1 0 0 1 6.72-3.14l-.13.07-4.35 2.51a.7.7 0 0 0-.35.61l-.02 6.14Zm1-2.16 2.37-1.37 2.37 1.37v2.73l-2.37 1.37-2.37-1.37V10.6Z"/></svg>';
  }
  if(pid==='anthropic-claude'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#D97757" stroke-width="2" stroke-linecap="round" d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/><circle cx="12" cy="12" r="2.2" fill="#D97757" stroke="none"/></svg>';
  }
  if(pid==='cursor'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#38BDF8" fill-opacity=".22" stroke="#38BDF8" stroke-width="1.6" stroke-linejoin="round" d="M12 3 20 7.6v8.8L12 21l-8-4.6V7.6L12 3Z"/><path fill="none" stroke="#38BDF8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M12 12 20 7.6M12 12v9M12 12 4 7.6"/></svg>';
  }
  if(pid==='vscode'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#007ACC" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M17.5 3.5 21 5.2v13.6l-3.5 1.7L8 12l9.5-8.5ZM8 12 4.2 15.2 3 14.3V9.7l1.2-.9L8 12Z"/><path fill="none" stroke="#38BDF8" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="m17.5 3.5-9.5 8.5 9.5 8.5"/></svg>';
  }
  if(pid==='windsurf'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#09B6A2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 17c3.2-5.5 6.8-8.8 11-10-1.2 4.2.4 7.5 5 9-3.8 1.5-8.2 1.8-16 1Z"/><path fill="none" stroke="#5EEAD4" stroke-width="1.6" stroke-linecap="round" d="M5 20h14"/></svg>';
  }
  if(pid==='cline'){
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="3" fill="#A855F7" fill-opacity=".18" stroke="#A855F7" stroke-width="1.7"/><path fill="none" stroke="#D8B4FE" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="m8 10 2.5 2.2L8 14.4M12.5 14.5h3.5"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="#94A3B8" stroke-width="1.6"/><path fill="none" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" d="M8.5 12h7M12 8.5v7"/></svg>';
}

const state = {
  page:'overview',runtime:null,server:null,telemetry:null,tools:[],events:[],logs:[],
  goalRooms:null,goalRoomStats:null,goalRoomsLoading:false,goalRoomsError:null,
  goalRoomsLastSuccessAt:null,goalRoomsSignature:null,
  terminalMode:'off',systemControlMode:'off',roots:[],readOnlyRoots:[],search:'',config:null,
  connectionEditor:null,connectorEndpoint:LOCAL_MCP_ENDPOINT,connectorEndpointUserEdited:false,universalConnector:null,universalConnectorSettings:null,universalConnectorDraft:{publicUrl:'',tunnelToken:'',oauthPassword:''},universalConnectorWorking:false,universalConnectorCredential:null,universalClients:{},universalClientWorking:null,pendingRuntimeStart:false,notice:null,browserPath:null,maintenance:null,
  browserItems:[],browserSkipped:0,selectedFile:null,selectedTool:null,lastToolFetch:0,
  browserScrollByPath:{},browserPreviewScrollTop:0,
  apiOnline:false,apiError:null,apiLastSuccessAt:null,safetyEvents:[],permissions:null,
  connectedAccounts:[],connectedAccountsSummary:null,connectedAccountsUpdatedAt:null,
  toolsStatus:'loading',toolsError:null,toolsEverLoaded:false,
  automationMode:'off',headlessBackground:false,browserAgent:null,browserAgentWorking:false,browserImage:null,browserImageSession:null
};
let goalRoomsRequest=null;

function esc(v){return String(v==null?'':v).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function bytes(n){if(!n)return '0 B';var i=0,v=Number(n),u=['B','KB','MB','GB','TB'];while(v>=1024&&i<4){v/=1024;i++}return v.toFixed(i?1:0)+' '+u[i]}
function healthAge(iso){var t=iso?Date.parse(iso):NaN;if(!Number.isFinite(t))return '—';var ms=Math.max(0,Date.now()-t);return ms<1000?'<1s':Math.floor(ms/1000)+'s'}
function toolCountDisplay(){return state.toolsEverLoaded?String(state.tools.length):state.toolsStatus==='loading'?'…':'—'}
function toolCountDescription(){return state.toolsStatus==='error'?(state.toolsEverLoaded?'last known catalog · refresh failed':'catalog unavailable'):state.toolsStatus==='loading'&&!state.toolsEverLoaded?'loading catalog':'registered MCP tools'}
function fmtTime(iso){if(!iso)return '—';try{return new Date(iso).toLocaleTimeString()}catch(_){return '—'}}
function uptime(s){s=Math.floor(s||0);var a=[];if(s>=86400)a.push(Math.floor(s/86400)+'d');if(s>=3600)a.push(Math.floor(s%86400/3600)+'h');a.push(Math.floor(s%3600/60)+'m');return a.join(' ')}
function stat(label,value,sub,cls){var compact=String(value==null?'':value).length>9?' compact':'';return '<div class="stat '+(cls||'')+compact+'"><small>'+label+'</small><strong>'+esc(value)+'</strong><span>'+esc(sub)+'</span></div>'}
function kv(label,value,mono){return '<div class="kv"><span>'+esc(label)+'</span><b class="'+(mono?'mono':'')+'">'+esc(value)+'</b></div>'}
function meter(label,value,text){var n=value==null?NaN:Number(value),w=Number.isFinite(n)?Math.max(0,Math.min(100,n)):0;return '<div class="meter-block"><div><span>'+esc(label)+'</span><b>'+esc(text)+'</b></div><div class="meter" role="progressbar" aria-label="'+esc(label)+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+w.toFixed(1)+'"><span class="meter-fill" style="transform:scaleX('+(w/100)+')"></span></div></div>'}
function healthItem(label,good,value,bad){return '<div class="health-item '+(good?'good':'bad')+'"><i></i><small>'+esc(label)+'</small><strong>'+esc(good?value:bad)+'</strong></div>'}
function eventRow(e){
  return `<div class="event-row"><b>#${esc(e.id||'—')}</b><div><strong>${esc(e.type||e.action||'event')}</strong><small>${esc(e.message||JSON.stringify(e.data||{}))}</small></div><time>${esc(fmtTime(e.timestamp||e.at))}</time></div>`;
}
function overviewKpi(iconName,label,value,sub,tone,navTarget){
  return '<button class="overview-kpi '+esc(tone||'blue')+'"'+(navTarget?' data-nav="'+esc(navTarget)+'"':'')+'><span class="overview-kpi-icon">'+icon(iconName)+'</span><span class="overview-kpi-copy"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong><em>'+esc(sub)+'</em></span><span class="overview-kpi-arrow">›</span></button>';
}
function overviewInfoRow(iconName,label,value,mono){
  return '<div class="overview-info-row"><span>'+icon(iconName)+'</span><small>'+esc(label)+'</small><b class="'+(mono?'mono':'')+'">'+esc(value)+'</b></div>';
}
function overviewActivityRow(e,index){
  var message=e&&e.message?e.message:(e&&e.type?e.type:(e&&e.action?e.action:'ForgeLink activity'));
  var when=healthAge(e&&(e.timestamp||e.at));
  return '<div class="overview-activity-row"><i class="'+(index===2?'blue':'green')+'"></i><strong>'+esc(message)+'</strong><time>'+esc(when==='—'?'—':when+' ago')+'</time></div>';
}
function overviewQuickAction(iconName,label,target){
  return '<button class="overview-action" data-nav="'+esc(target)+'"><span>'+icon(iconName)+'</span><strong>'+esc(label)+'</strong><b>›</b></button>';
}

async function api(path,opt){
 opt=opt||{};
 var headers=Object.assign({'accept':'application/json'},opt.headers||{});
 if((opt.method||'GET').toUpperCase()!=='GET'){
   try{var local=await bridge.localControlToken();if(local&&local.token)headers['x-forgelink-local-control']=local.token}catch(_){}
 }
 if(opt.body!=null&&!headers['content-type']&&!headers['Content-Type']) headers['content-type']='application/json';
 if(typeof bridge.dashboardRequest==='function'){
   var proxied;
   try{proxied=await bridge.dashboardRequest({path:path,method:opt.method||'GET',headers:headers,body:opt.body});}
   catch(e){throw Error('Dashboard connection failed: '+(e&&e.message?e.message:'network error'));}
   var proxiedData={};
   try{proxiedData=JSON.parse(proxied&&proxied.bodyText?proxied.bodyText:'{}')}catch(_){}
   if(!proxied||!proxied.ok)throw Error(proxiedData.error||('Request failed ('+(proxied&&proxied.status||'unknown')+')'));
   return proxiedData;
 }
 var r;
 try{r=await fetch(API+path,Object.assign({},opt,{headers:headers}));}
 catch(e){throw Error('Dashboard connection failed: '+(e&&e.message?e.message:'network error'));}
 var d=await r.json().catch(function(){return{}});
 if(!r.ok)throw Error(d.error||('Request failed ('+r.status+')'));
 return d;
}

async function loadGoalRooms(){
 if(goalRoomsRequest)return goalRoomsRequest;
 state.goalRoomsLoading=!state.goalRoomsLastSuccessAt;
 var previousError=state.goalRoomsError;
 goalRoomsRequest=api('/goal-rooms?limit=50&messageLimit=50').then(function(payload){
   var rooms=Array.isArray(payload.rooms)?payload.rooms:[],stats=payload.stats||{};
   var signature=JSON.stringify([rooms,stats]);
   var changed=signature!==state.goalRoomsSignature||previousError!==null;
   state.goalRooms=rooms;
   state.goalRoomStats=stats;
   state.goalRoomsSignature=signature;
   state.goalRoomsError=null;
   state.goalRoomsLastSuccessAt=new Date().toISOString();
   return {changed:changed};
 }).catch(function(error){
   var message=error&&error.message?error.message:'Goal Room data is unavailable';
   var changed=message!==state.goalRoomsError;
   state.goalRoomsError=message;
   return {changed:changed};
 }).finally(function(){state.goalRoomsLoading=false;goalRoomsRequest=null});
 return goalRoomsRequest;
}

async function refreshGoalRoomsPage(){
 var result=await loadGoalRooms();
 if(state.page==='goals'&&!state.connectionEditor&&!userIsEditing()&&(result.changed||state.goalRoomsLastSuccessAt))renderContent();
}

function userIsEditing(){
 var el=document.activeElement;
 if(state.connectionEditor)return true;
 if(!el||el===document.body)return false;
 return !!el.closest('input,textarea,select,[contenteditable="true"]');
}
function formatRemainingTime(expiresAt){
  var t=Number(expiresAt);
  if(!Number.isFinite(t))t=Date.parse(expiresAt||'');
  if(!Number.isFinite(t))return '00:00';
  var diff=Math.max(0,t-Date.now()),totalSec=Math.floor(diff/1000);
  if(totalSec<=0)return '00:00';
  var s=totalSec%60,m=Math.floor((totalSec%3600)/60),h=Math.floor(totalSec/3600);
  if(totalSec>=86400){
    var d=Math.floor(totalSec/86400);
    h=Math.floor((totalSec%86400)/3600);
    return d+'d '+String(h).padStart(2,'0')+'h '+String(m).padStart(2,'0')+'m';
  }
  if(totalSec>=3600){
    return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
  }
  return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
}
function maintenanceBanner(){
  var m=state.maintenance;
  if(!m||m.enabled!==true)return '';
  var expiresAt=m.expiresAt,remainingMs=Math.max(0,(expiresAt?Number(expiresAt):0)-Date.now());
  if(remainingMs<=0)return '';
  var timeStr=formatRemainingTime(expiresAt),ttl=Number(m.durationMs)||15*60*1000;
  var pct=Math.min(100,Math.max(0,Math.round((remainingMs/ttl)*100)));
 return '<div class="maintenance-banner" role="alert">'+
   '<div class="maintenance-banner-main">'+
     '<div class="maintenance-banner-icon">'+icon('shield')+'</div>'+
     '<div class="maintenance-banner-copy">'+
       '<div class="maintenance-banner-heading">'+
         '<strong>Protected-Source Maintenance Active</strong>'+
         '<span class="maintenance-countdown" data-maintenance-countdown="'+esc(expiresAt)+'">'+esc(timeStr)+' remaining</span>'+
       '</div>'+
       '<p>ForgeLink runtime and security sources are temporarily unlocked for ChatGPT. The backend will automatically restart into protected mode when this window closes.</p>'+
     '</div>'+
   '</div>'+
   '<div class="maintenance-banner-actions">'+
     '<button class="ghost danger" id="toggleMaintenanceBanner" type="button">Disable now</button>'+
   '</div>'+
   '<div class="maintenance-banner-meter"><i style="width:'+pct+'%"></i></div>'+
 '</div>';
}
function updateChrome(){
 var runtimeState=state.runtime&&state.runtime.state||'stopped',connected=runtimeState==='running',degraded=runtimeState==='degraded',starting=runtimeState==='starting';
 var maintenanceActive=state.maintenance&&state.maintenance.enabled===true&&((state.maintenance.expiresAt||0)>Date.now());
 var statusLabel=connected
   ? (maintenanceActive ? 'Protected Maintenance' : 'Connected')
   : degraded ? 'Needs attention'
   : starting ? 'Reconnecting…' : 'Stopped';
 var sync=document.querySelector('.sync-status');
 if(sync){sync.classList.toggle('api-bad',!state.apiOnline);sync.innerHTML='<i></i>'+esc(state.apiOnline?'Updated '+healthAge(state.telemetry&&state.telemetry.timestamp)+' ago':'Dashboard unavailable')}
 var toolBadge=document.querySelector('.sidebar-nav [data-nav="tools"] em');
 if(toolBadge){toolBadge.textContent=toolCountDisplay();toolBadge.title=toolCountDescription()}
 var status=document.querySelector('.aside-bottom .status');
 if(status){
   status.className='status '+(maintenanceActive&&connected?'maintenance':connected?'on':degraded?'warn':starting?'reconnecting':'');
   var strong=status.querySelector('strong');if(strong)strong.textContent=statusLabel;
 }
 var power=document.querySelector('#power');
 if(power){
   power.className='power '+(connected?'stop':degraded?'repair':'');
   power.textContent=connected?'Stop service':degraded?'Repair service':starting?'Starting…':'Start service';
   power.disabled=starting;
 }
 var runtimeToggle=document.querySelector('[data-toggle="runtime"]');
 if(runtimeToggle){
   runtimeToggle.classList.toggle('on', ['running','degraded'].includes(runtimeState));
 }
}
function captureWorkspaceScroll(){
 var body=document.querySelector('.browser-body');
 if(body&&state.browserPath)state.browserScrollByPath[state.browserPath]=body.scrollTop;
 var preview=document.querySelector('.file-preview pre');
 if(preview)state.browserPreviewScrollTop=preview.scrollTop;
}
function restoreWorkspaceScroll(){
 var body=document.querySelector('.browser-body');
 if(body){
  body.scrollTop=Number(state.browserScrollByPath[state.browserPath]||0);
  body.onscroll=function(){if(state.browserPath)state.browserScrollByPath[state.browserPath]=body.scrollTop};
 }
 var preview=document.querySelector('.file-preview pre');
 if(preview){
  preview.scrollTop=Number(state.browserPreviewScrollTop||0);
  preview.onscroll=function(){state.browserPreviewScrollTop=preview.scrollTop};
 }
}
function renderContent(){
 var content=document.querySelector('.content');
 if(!content){render();return}
 captureWorkspaceScroll();
 var scrollTop=content.scrollTop;
 content.innerHTML=maintenanceBanner()+(state.apiError?'<div class="api-alert"><div><strong>Dashboard data is unavailable</strong><span>'+esc(state.apiError)+'</span></div><button id="retryApi">Try again</button></div>':'')+page();
 bind();
 requestAnimationFrame(function(){var next=document.querySelector('.content');if(next)next.scrollTop=scrollTop;restoreWorkspaceScroll()});
}
async function refresh(options){
 options=options||{};
 var failures=[];
 var previousToolSignature=JSON.stringify(state.tools.map(function(t){return [t.name,t.description,t.access]}));
 var d=await bridge.getState().catch(function(){return null});
 if(d){
   state.runtime=d.runtime||state.runtime;
   state.config=d.configuration||state.config;
   state.maintenance=d.maintenance||state.maintenance;
   if(d.configuration){
     if(d.configuration.automationMode!=null) state.automationMode=d.configuration.automationMode;
     if(d.configuration.headlessBackground!=null) state.headlessBackground=!!d.configuration.headlessBackground;
   }
   if(d.automationMode!=null) state.automationMode=d.automationMode;
   if(d.headlessBackground!=null) state.headlessBackground=!!d.headlessBackground;
   if(d.browserAgent)state.browserAgent=d.browserAgent;
   if(Array.isArray(d.connections)&&state.config){
     var byId={};d.connections.forEach(function(x){byId[x.id]=x});
     state.config.connections=(state.config.connections||[]).map(function(x){return Object.assign({},x,byId[x.id]&&byId[x.id].runtime?{runtime:byId[x.id].runtime}:{})});
   }
 }
 try{state.server=await api('/status');state.roots=state.server.roots||[];state.readOnlyRoots=state.server.readOnlyRoots||[];state.terminalMode=state.server.terminalMode||'off';state.systemControlMode=state.server.systemControlMode||'off'}catch(e){failures.push('status: '+e.message)}
 try{var toolPayload=await api('/tools');if(!toolPayload||!Array.isArray(toolPayload.tools))throw Error('Tool catalog response is invalid');state.tools=toolPayload.tools;state.toolsEverLoaded=true;state.toolsStatus='ready';state.toolsError=null;state.lastToolFetch=Date.now()}catch(e){state.toolsStatus='error';state.toolsError=e&&e.message?e.message:'Tool catalog is unavailable';failures.push('tools: '+state.toolsError)}
 try{state.telemetry=await api('/telemetry')}catch(e){failures.push('telemetry: '+e.message)}
 if(typeof bridge.connectedAccounts==='function'){
   try{var acctPayload=await bridge.connectedAccounts();state.connectedAccounts=Array.isArray(acctPayload&&acctPayload.accounts)?acctPayload.accounts:[];state.connectedAccountsSummary=acctPayload&&acctPayload.summary||null;state.connectedAccountsUpdatedAt=acctPayload&&acctPayload.timestamp||null}catch(_){}
 }else{
   try{var acctApi=await api('/connected-accounts');state.connectedAccounts=Array.isArray(acctApi&&acctApi.accounts)?acctApi.accounts:[];state.connectedAccountsSummary=acctApi&&acctApi.summary||null;state.connectedAccountsUpdatedAt=acctApi&&acctApi.timestamp||null}catch(_){}
 }
 if(state.page==='connectors'&&typeof bridge.universalConnectorStatus==='function'){
    try{state.universalConnector=await bridge.universalConnectorStatus();if(typeof bridge.universalConnectorSettings==='function')state.universalConnectorSettings=await bridge.universalConnectorSettings();if(!state.connectorEndpointUserEdited&&state.universalConnector.endpoint)state.connectorEndpoint=state.universalConnector.endpoint;if(typeof bridge.universalConnectorClientsStatus==='function'){var clients=await bridge.universalConnectorClientsStatus();state.universalClients={};(clients||[]).forEach(function(client){state.universalClients[client.id]=client})}}catch(_){}
  }
  var goalRoomsChanged=false;
 if(state.page==='goals')goalRoomsChanged=(await loadGoalRooms()).changed;
 if(state.page==='settings')try{state.permissions=await api('/permissions')}catch(e){failures.push('permissions: '+e.message)}
 if(state.page==='logs')try{state.logs=(await api('/logs?source=server')).lines||[]}catch(e){failures.push('logs: '+e.message)}
 if(state.page==='safety')try{var safetyData=await api('/safety');if(state.server)state.server.safety=safetyData.status||state.server.safety;state.safetyEvents=safetyData.events||[]}catch(e){failures.push('safety: '+e.message)}
 state.apiOnline=failures.length===0;
 state.apiError=failures.length?failures.join(' · '):null;
 if(state.apiOnline)state.apiLastSuccessAt=new Date().toISOString();
 var toolsChanged=previousToolSignature!==JSON.stringify(state.tools.map(function(t){return [t.name,t.description,t.access]}));
 if(state.page==='workspace'&&state.browserPath&&!options.background)await loadBrowser(state.browserPath,true);
 if(!document.querySelector('.shell')){render();return}
 updateChrome();
 if((!options.background||(state.page==='tools'&&toolsChanged)||(state.page==='goals'&&goalRoomsChanged))&&!state.connectionEditor&&!userIsEditing())renderContent();
}

function paintToast(){
 var old=document.querySelector('.toast');if(old)old.remove();
 if(!state.notice)return;
 var el=document.createElement('div');
 el.className='toast '+(state.notice.bad?'bad':'');
 el.textContent=(state.notice.bad?'! ':'✓ ')+state.notice.msg;
 document.body.appendChild(el);
}
function toast(msg,bad){
 state.notice={msg:msg,bad:!!bad};
 paintToast();
 setTimeout(function(){if(state.notice&&state.notice.msg===msg){state.notice=null;paintToast()}},3500);
}
function nav(){
 return NAV.map(function(x){return '<button class="nav '+(state.page===x[0]?'active':'')+'" data-nav="'+x[0]+'"><i>'+icon(x[2])+'</i><span>'+x[1]+'</span>'+(x[0]==='tools'?'<em title="'+esc(toolCountDescription())+'">'+esc(toolCountDisplay())+'</em>':'')+'</button>'}).join('');
}
function shell(){
 var title=NAV.find(function(x){return x[0]===state.page})[1],runtimeState=state.runtime&&state.runtime.state||'stopped',connected=runtimeState==='running',degraded=runtimeState==='degraded',live=connected;
 var maintenanceActive=state.maintenance&&state.maintenance.enabled===true&&((state.maintenance.expiresAt||0)>Date.now());
 var statusLabel=connected?(maintenanceActive?'Protected Maintenance':'Connected'):degraded?'Needs attention':runtimeState==='starting'?'Reconnecting…':'Stopped',powerLabel=live?'Stop service':degraded?'Repair service':'Start service';
 var freshness=state.apiOnline?'Updated '+healthAge(state.telemetry&&state.telemetry.timestamp)+' ago':'Dashboard unavailable';
  var maintenancePill=maintenanceActive?'<span class="maintenance-pill" title="Protected-source maintenance window is active"><i></i><span>Maintenance: <strong data-maintenance-header-countdown="'+esc(state.maintenance.expiresAt)+'">'+esc(formatRemainingTime(state.maintenance.expiresAt))+'</strong></span></span>':'';
  var autoMode=state.automationMode||'off',autoActive=autoMode==='headless';
  var automationPill='<span class="automation-pill '+(autoActive?'headless':'off')+'" title="Automation: '+(autoActive?'Autonomous headless mode active':'Disabled')+'"><i></i><span>Automation: <strong>'+(autoActive?'HEADLESS':'OFF')+'</strong></span></span>';
  return '<div class="shell"><aside class="sidebar"><div class="brand"><img src="./logo.png" alt="ForgeLink logo" onerror="this.onerror=null;this.src=&quot;./assets/favicon.png&quot;"><div><strong>ForgeLink</strong><small>Control Center</small></div></div><nav class="sidebar-nav">'+nav()+'</nav><div class="aside-bottom"><span class="status-heading">Service Status</span><div class="status '+(maintenanceActive&&connected?'maintenance':connected?'on':degraded?'warn':runtimeState==='starting'?'reconnecting':'')+'"><i></i><div><strong>'+statusLabel+'</strong><small>Local service · '+(state.server&&state.server.version?'v'+esc(state.server.version):'version unavailable')+'</small></div></div><button class="power '+(live?'stop':degraded?'repair':'')+'" id="power">'+powerLabel+'</button></div></aside><main><header class="app-header"><div class="page-title"><h1>'+title+'</h1></div><div class="head-actions">'+automationPill+maintenancePill+'<span class="sync-status '+(state.apiOnline?'':'api-bad')+'"><i></i>'+esc(freshness)+'</span><button class="icon-button" id="refresh" title="Refresh">'+icon('refresh')+'</button><span class="avatar" title="Vidit Shah">VS</span><div class="window-controls"><button data-window-action="minimize" title="Minimize">'+icon('minimize')+'</button><button data-window-action="maximize" title="Maximize">'+icon('maximize')+'</button><button class="window-close" data-window-action="close" title="Close">'+icon('close')+'</button></div></div></header><section class="content">'+maintenanceBanner()+(state.apiError?'<div class="api-alert"><div><strong>Dashboard data is unavailable</strong><span>'+esc(state.apiError)+'</span></div><button id="retryApi">Try again</button></div>':'')+page()+'</section></main></div>';
}

function accountStatusLabel(status){
  if(status==='connected')return 'Connected';
  if(status==='authorized')return 'Authorized';
  if(status==='configured')return 'Configured';
  if(status==='expired')return 'Expired';
  return 'Idle';
}
function accountStatusTone(status){
  if(status==='connected')return 'connected';
  if(status==='authorized'||status==='configured')return 'authorized';
  if(status==='expired')return 'expired';
  return 'idle';
}
function connectedAccountCard(account){
  var pid=account.providerId||'other';
  var status=account.status||'authorized';
  var scopes=Array.isArray(account.scopes)&&account.scopes.length?account.scopes.join(', '):'Standard MCP';
  var hosts=Array.isArray(account.redirectHosts)&&account.redirectHosts.length?account.redirectHosts.join(', '):(account.source==='local-config'?'Local configuration':'Direct MCP');
  var activityText=account.requestCount>0?(account.requestCount+' req'+(account.requestCount===1?'':'s')+(account.lastTool?' · '+account.lastTool:account.lastMethod?' · '+account.lastMethod:'')):'No requests in this session';
  var lastSeen=account.lastSeenAt?(healthAge(account.lastSeenAt)+' ago'):(account.authorizedAt?'Authorized '+fmtTime(account.authorizedAt):'Ready');
  var sessionDetail=account.tokenExpiresAt?('Token expires '+fmtTime(account.tokenExpiresAt)):(account.configPath?account.configPath:(account.endpoint||'—'));
  var clientDetail=account.clientVersion?(account.accountLabel+' · v'+account.clientVersion):(account.accountLabel||account.providerName);
  var revokeButton=account.revocable?'<button class="ghost danger account-revoke-btn" data-revoke-account="'+esc(account.id)+'">'+(account.source==='local-config'?'Disconnect':'Revoke')+'</button>':'';
  return '<article class="account-card account-provider-'+esc(pid)+'">'+
    '<div class="account-card-head">'+
      '<div class="account-brand">'+
        '<span class="account-logo-wrap account-logo-'+esc(pid)+'">'+providerLogo(pid)+'</span>'+
        '<div class="account-title-group">'+
          '<div class="account-provider-row"><strong>'+esc(account.providerName||'AI Account')+'</strong><span class="account-vendor-tag">'+esc(account.vendor||'MCP')+'</span></div>'+
          '<small>'+esc(clientDetail)+'</small>'+
        '</div>'+
      '</div>'+
      '<div class="account-head-actions"><span class="account-status-pill '+esc(accountStatusTone(status))+'"><i></i>'+esc(accountStatusLabel(status))+'</span>'+revokeButton+'</div>'+
    '</div>'+
    '<div class="account-details-grid">'+
      '<div class="account-detail-cell"><span>Connection</span><strong>'+esc(account.connectionType||'MCP')+'</strong><small>'+esc(account.transport||'HTTPS + OAuth 2.1')+'</small></div>'+
      '<div class="account-detail-cell"><span>Origin / Callback</span><strong class="mono">'+esc(hosts)+'</strong><small>'+esc(account.endpoint||'Local MCP')+'</small></div>'+
      '<div class="account-detail-cell"><span>Scopes</span><strong class="mono">'+esc(scopes)+'</strong><small>'+esc(account.clientId?'Client '+account.clientId.slice(0,14)+'…':'Local client')+'</small></div>'+
      '<div class="account-detail-cell"><span>Activity &amp; Session</span><strong>'+esc(activityText)+'</strong><small title="'+esc(sessionDetail)+'">'+esc(lastSeen)+' · '+esc(sessionDetail)+'</small></div>'+
    '</div>'+
  '</article>';
}
function connectedAccountsSection(compact){
  var accounts=state.connectedAccounts||[];
  var summary=state.connectedAccountsSummary||{total:accounts.length,connectedCount:0,authorizedCount:0,configuredCount:0,providerCount:0};
  var activeTotal=summary.connectedCount+summary.authorizedCount+summary.configuredCount;
  if(compact){
    var items=accounts.length?accounts.slice(0,6).map(function(a){
      var pid=a.providerId||'other',st=a.status||'authorized';
      var sub=a.redirectHosts&&a.redirectHosts.length?a.redirectHosts[0]:(a.connectionType||'MCP');
      return '<div class="overview-account-item">'+
        '<span class="account-logo-wrap sm account-logo-'+esc(pid)+'">'+providerLogo(pid)+'</span>'+
        '<div class="overview-account-copy"><strong>'+esc(a.providerName)+' · '+esc(a.vendor)+'</strong><small>'+esc(a.accountLabel)+' · '+esc(sub)+'</small></div>'+
        '<span class="account-status-pill '+esc(accountStatusTone(st))+'"><i></i>'+esc(accountStatusLabel(st))+'</span>'+
      '</div>';
    }).join(''):'<div class="empty">No AI accounts connected yet. Open AI Connectors to link Google Gemini, ChatGPT, Claude, or local IDEs.</div>';
    return '<section class="panel overview-accounts-panel"><div class="overview-panel-head"><div class="overview-panel-title"><span class="panel-icon blue">'+icon('link')+'</span><div><h3>Connected AI accounts</h3><p>Separate OAuth &amp; MCP connections by provider</p></div></div><div class="overview-accounts-head-right"><span class="overview-accounts-count">'+esc(activeTotal+' active · '+summary.providerCount+' provider'+(summary.providerCount===1?'':'s'))+'</span><button class="text" data-nav="connectors">Manage&nbsp; →</button></div></div><div class="overview-accounts-grid">'+items+'</div></section>';
  }
  var body=accounts.length?'<div class="connected-accounts-grid">'+accounts.map(connectedAccountCard).join('')+'</div>':'<div class="connected-accounts-empty"><strong>No AI accounts have authorized ForgeLink yet.</strong><small>Connect Google Gemini, ChatGPT (OpenAI), Claude, or a local IDE below. Once authorized or configured, each account appears here separately with its provider logo and live session details.</small></div>';
  return '<section class="connected-accounts-panel"><div class="connector-section-heading"><div><small>CONNECTED ACCOUNTS &amp; CLIENTS</small><h3>Authorized AI providers</h3><p>Each connected AI account and local MCP client is tracked separately with its provider identity, scopes, callback origin, and live request activity.</p></div><div class="connected-accounts-summary"><span class="account-summary-chip live"><i></i>'+esc(summary.connectedCount)+' live</span><span class="account-summary-chip">'+esc(summary.authorizedCount+summary.configuredCount)+' ready</span><span class="account-summary-chip">'+esc(summary.providerCount)+' providers</span></div></div>'+body+'</section>';
}

function overview(){
 var s=state.server||{},r=state.runtime||{},t=state.telemetry||{},sys=t.system||{},svc=t.service||{},c=Object.values(r.connections||{}),live=c.filter(function(x){return x.state==='running'}).length,en=(state.config&&state.config.connections||[]).filter(function(x){return x.enabled!==false}).length,j=t.jobs||[],ev=(t.recentEvents||state.events||[]).slice().reverse(),runningJobs=j.filter(function(x){return x.status==='running'}).length;
 var runtimeGood=r.state==='running',runtimeWarn=r.state==='degraded',healthGood=!!(r.backend&&r.backend.healthy),connectionsGood=en>0&&live===en;
 return '<div class="overview-hero '+(runtimeGood?'good':runtimeWarn?'warn':'')+'"><div class="overview-check">'+icon(runtimeGood?'check':'pulse')+'</div><div class="overview-hero-copy"><span>SYSTEM STATUS</span><h2>'+esc(connectedSummary(r.state))+'</h2><p>'+(runtimeGood?'All services are operational. ':'')+'Monitor ForgeLink services, connected AI accounts, and local machine usage from one place.</p></div><div class="overview-status-card"><i class="'+(runtimeGood?'good':runtimeWarn?'warn':'bad')+'"></i><div><strong>'+esc(runtimeGood?'All services operational':runtimeWarn?'Attention required':'Service stopped')+'</strong><small>'+esc(live+'/'+en+' ChatGPT connection'+(en===1?'':'s')+' live')+'</small></div><b>›</b></div></div>'+
 '<div class="overview-kpi-grid">'+
 overviewKpi('link','Connections',live+'/'+en,'connected / enabled','blue','settings')+
 overviewKpi('cube','Available tools',toolCountDisplay(),toolCountDescription(),'violet','tools')+
 overviewKpi('database','Running jobs',runningJobs,j.length+' total records','green','terminal')+
 overviewKpi('clock','Uptime',uptime(svc.uptimeSeconds),'local service','orange','logs')+
 '</div>'+
 connectedAccountsSection(true)+
 '<div class="overview-main-grid"><section class="panel overview-service-panel"><div class="overview-panel-head"><div class="overview-panel-title"><span class="panel-icon blue">'+icon('pulse')+'</span><div><h3>ForgeLink services</h3><p>Service health and connection status</p></div></div><span class="overview-health-pill '+(runtimeGood?'good':runtimeWarn?'warn':'bad')+'"><i></i>'+esc(runtimeGood?'Healthy':runtimeWarn?'Attention':'Stopped')+'</span></div><div class="health-grid overview-health-grid">'+healthItem('MCP backend',healthGood,'Healthy','Offline')+healthItem('Connections',connectionsGood,live+' of '+en,'Partial')+healthItem('Terminal',!!s.terminalEnabled,(s.terminalMode||'On'),'Off')+healthItem('Dashboard',!!s.dashboardPort,'Port '+(s.dashboardPort||'—'),'Offline')+'</div><div class="overview-service-meta">'+overviewInfoRow('link','MCP endpoint','127.0.0.1:'+(s.port||24024)+'/mcp',true)+overviewInfoRow('shield','Authentication',s.authentication||'—',false)+overviewInfoRow('activity','Last health check',healthAge(r.checkedAt)+' ago',false)+'</div></section>'+
 '<section class="panel overview-machine-panel"><div class="overview-panel-head"><div class="overview-panel-title"><span class="panel-icon blue">'+icon('monitor')+'</span><div><h3>Local computer usage</h3><p>CPU, memory and system resources</p></div></div><span class="muted">Updated '+healthAge(t.timestamp)+' ago</span></div><div class="metric-bars overview-meters">'+meter('CPU usage',sys.cpuPercent,sys.cpuPercent==null?'Sampling':sys.cpuPercent.toFixed(0)+'%')+meter('Memory usage',sys.totalMemory?sys.usedMemory/sys.totalMemory*100:null,sys.totalMemory?Math.round(sys.usedMemory/sys.totalMemory*100)+'%':'—')+'</div><div class="overview-machine-list">'+overviewInfoRow('cpu','CPU cores',sys.cpuCount||'—',false)+overviewInfoRow('memory','ForgeLink memory',bytes(sys.processRss),false)+overviewInfoRow('database','Node heap',bytes(sys.heapUsed)+' / '+bytes(sys.heapTotal),false)+overviewInfoRow('id','Process ID',sys.pid||'—',true)+'</div></section></div>'+
 '<div class="overview-bottom-grid"><section class="panel overview-activity-panel"><div class="overview-panel-head"><div class="overview-panel-title"><span class="panel-icon blue">'+icon('list')+'</span><div><h3>Recent activity</h3><p>Latest events and service activity</p></div></div><button class="text" data-nav="events">View all&nbsp; →</button></div><div class="overview-activity-list">'+(ev.length?ev.slice(0,3).map(overviewActivityRow).join(''):'<div class="empty">No recent runtime activity.</div>')+'</div></section>'+
 '<section class="panel overview-actions-panel"><div class="overview-panel-head"><div class="overview-panel-title"><span class="panel-icon blue">'+icon('lightning')+'</span><div><h3>Quick actions</h3><p>Common tasks and shortcuts</p></div></div></div><div class="overview-actions-grid">'+overviewQuickAction('terminal','Open Terminal','terminal')+overviewQuickAction('link','Open AI Mesh','goals')+overviewQuickAction('folder','Open Workspace','workspace')+overviewQuickAction('settings','System Settings','settings')+'</div></section></div>';
}

function connectedSummary(runtimeState){return runtimeState==='running'?'ForgeLink is running normally':runtimeState==='degraded'?'ForgeLink needs attention':'ForgeLink is currently stopped'}

function access(){
 var s=state.server||{},c=state.config||{};
 function list(a,ro){return a.length?a.map(function(x){return '<div class="data-row"><span class="file-icon">⌁</span><div class="grow"><strong>'+esc(x)+'</strong><small>'+(ro?'READ ONLY':'READ + WRITE')+' · approved boundary</small></div><button class="ghost danger" data-root="'+encodeURIComponent(x)+'">Remove</button></div>'}).join(''):'<div class="empty">No roots configured.</div>'}
 return '<div class="page-hero"><div><small class="eyebrow">Access & security</small><h2>Control what ForgeLink can access.</h2><p>Review approved workspaces, read-only locations, authentication and local control policies.</p></div><button class="primary" id="choose">＋ Add workspace</button></div><div class="stats">'+stat('WRITE ROOTS',state.roots.length,'approved','violet')+stat('READ ONLY',state.readOnlyRoots.length,'observation','cyan')+stat('TERMINAL',(s.terminalMode||'off').toUpperCase(),'execution gate','amber')+stat('WINDOWS',(s.systemControlMode||'off').toUpperCase(),'system gate','cyan')+stat('AUTH',s.authentication||'—','transport','green')+'</div><div class="grid-2"><section class="panel"><div class="ph"><div><small>WRITE ACCESS</small><h3>Approved workspaces</h3></div><b class="count">'+state.roots.length+'</b></div>'+list(state.roots,false)+'</section><section class="panel"><div class="ph"><div><small>READ ONLY</small><h3>Observation roots</h3></div><b class="count">'+state.readOnlyRoots.length+'</b></div>'+list(state.readOnlyRoots,true)+'</section></div><div class="grid-3"><section class="panel"><small>AUTHENTICATION</small><h3>'+esc(s.authentication||'Unknown')+'</h3><p>Transport authentication from the running MCP service.</p></section><section class="panel"><small>LAUNCH AT LOGIN</small><h3>'+((c.launchAtLogin)?'ENABLED':'DISABLED')+'</h3><button class="ghost" id="loginToggle">'+(c.launchAtLogin?'Disable':'Enable')+' launch at login</button></section><section class="panel"><small>TERMINAL POLICY</small><h3>'+esc((s.terminalMode||'off').toUpperCase())+'</h3><p>Independent execution gate.</p><button class="ghost" data-nav="terminal">Configure →</button></section></div><section class="panel"><div class="ph"><div><small>SECURITY BOUNDARY</small><h3>What ForgeLink enforces</h3></div></div><div class="notice-grid"><div><b>1</b><p>Filesystem operations stay inside approved roots.</p></div><div><b>2</b><p>Terminal execution follows the selected policy.</p></div><div><b>3</b><p>Runtime credentials are never returned to the renderer.</p></div></div></section>';
}

function tools(){
 var q=state.search.trim().toLowerCase(),ts=state.tools.filter(function(t){return !q||JSON.stringify(t).toLowerCase().indexOf(q)>=0}),groups={};
 ts.forEach(function(t){var n=t.name||String(t),g=n.includes('.')?n.split('.')[0]:(n.includes('_')?n.split('_')[0]:'core');(groups[g]||(groups[g]=[])).push(t)});
 Object.keys(groups).forEach(function(g){groups[g].sort(function(a,b){return String(a.name||a).localeCompare(String(b.name||b))})});
 var names=Object.keys(groups).sort(),columns=[[],[]],weights=[0,0];
 names.forEach(function(g){var target=weights[0]<=weights[1]?0:1;columns[target].push(g);weights[target]+=groups[g].length+1.5});
 function namespaceCard(g){return '<section class="tool-namespace-card"><div class="tool-namespace-head"><div class="tool-namespace-title"><span class="tool-namespace-icon">'+icon('grid')+'</span><div><small>NAMESPACE</small><h3>'+esc(g)+'</h3></div></div><b class="tool-namespace-count">'+groups[g].length+'</b></div><div class="tool-list">'+groups[g].map(function(t){var access=String(t.access||'Read'),tone=access.toLowerCase().replace(/[^a-z0-9]+/g,'-');return '<button class="tool-row" data-tool="'+esc(t.name||'')+'"><span class="tool-glyph">'+icon('grid')+'</span><div class="grow"><strong>'+esc(t.name||t)+'</strong><small>'+esc(t.description||'MCP capability')+'</small></div><em class="tool-access '+esc(tone)+'">'+esc(access)+'</em><span class="tool-row-arrow">→</span></button>'}).join('')+'</div></section>'}
 var freshness=state.lastToolFetch?healthAge(new Date(state.lastToolFetch).toISOString()):'—';
 var toolHeading=!state.toolsEverLoaded?(state.toolsStatus==='loading'?'loading tools…':'tools unavailable.'):state.toolsStatus==='error'?'last known tools.':'available tools.';
 var d=state.selectedTool?'<section class="panel detail-panel tool-detail-panel"><div class="ph"><div><small>CAPABILITY DETAIL</small><h3>'+esc(state.selectedTool.name||'Tool')+'</h3></div><button class="ghost" id="closeTool">Close</button></div><div class="detail-grid">'+kv('Status','EXPOSED')+kv('Access',state.selectedTool.access||'Read')+kv('Namespace',(state.selectedTool.name||'core').split(/[._]/)[0])+kv('Description',state.selectedTool.description||'No description')+'</div><div class="schema"><small>INPUT SCHEMA</small><pre>'+esc(JSON.stringify(state.selectedTool.inputSchema||state.selectedTool.input_schema||state.selectedTool.parameters||{},null,2))+'</pre></div></section>':'';
 var catalog=ts.length?'<div class="namespace-grid">'+columns.map(function(column){return '<div class="namespace-column">'+column.map(namespaceCard).join('')+'</div>'}).join('')+'</div>':state.toolsStatus==='error'&&!state.toolsEverLoaded?'<section class="tool-empty-state"><strong>Tool catalog unavailable.</strong><small>'+esc(state.toolsError||'The live registry could not be loaded. Try refresh after connectivity is restored.')+'</small></section>':'<section class="tool-empty-state"><strong>No matching capabilities.</strong><small>Try a broader search or clear the filter.</small></section>';
 return '<div class="tool-catalog-page"><div class="page-hero tool-catalog-hero"><div><small class="eyebrow">Live MCP catalog</small><h2><span>'+toolCountDisplay()+'</span> '+toolHeading+'</h2><p>Browse the actual tools registered by the running ForgeLink MCP backend. The catalog reconciles automatically with the live registry.</p></div><div class="tool-hero-metrics"><div class="catalog-badge"><strong>'+ts.length+'</strong><small>matching now</small></div><div class="catalog-live"><i></i><div><strong>Live registry</strong><small>'+(freshness==='—'?'waiting for sync':freshness+' ago')+'</small></div></div></div></div><div class="toolbar tool-toolbar"><label class="search tool-search">⌕<input id="search" value="'+esc(state.search)+'" placeholder="Search tool, namespace or description…"></label><span class="tool-toolbar-meta"><b>'+names.length+'</b> namespaces · <b>'+ts.length+'</b> shown</span><button class="ghost tool-refresh" id="refreshTools">'+icon('refresh')+'<span>Refresh</span></button></div>'+d+catalog+'</div>';
}

function systemControlPage(){
 var s=state.server||{},mode=state.systemControlMode||'off',active=mode!=='off',full=mode==='full';
 var caps=[
  ['Control status','system_control_status','Host platform, policy and native capability state'],
  ['Overview','system_overview','Bounded host-native operational snapshot'],
  ['Installed apps','system_installed_apps','Bounded native application inventory'],
  ['Services','system_services','Windows services / launchd / systemd'],
  ['Processes','system_processes','PID + executable metadata'],
  ['Network','system_network','Host-native network configuration'],
  ['Power','system_power','Power and battery state where available']
 ];
 return '<div class="page-hero"><div><small class="eyebrow">System control</small><h2>Native visibility across Windows, macOS and Linux.</h2><p>ForgeLink detects the host automatically and exposes only the bounded capabilities implemented for that operating system.</p></div><div class="seg">'+['off','read','full'].map(function(m){return '<button class="'+(mode===m?'sel':'')+'" data-system-mode="'+m+'">'+m.toUpperCase()+'</button>'}).join('')+'</div></div>'+
 '<div class="stats">'+stat('POLICY',mode.toUpperCase(),full?'read + supported host actions':active?'native read only':'disabled',full?'green':active?'cyan':'amber')+stat('SYSTEM TOOLS',caps.length,'cross-platform capabilities','violet')+stat('HOST SAFETY','NATIVE','OS privacy + ACLs enforced','cyan')+stat('TERMINAL',(s.terminalMode||'off').toUpperCase(),'separate execution gate','amber')+'</div>'+
 '<div class="grid-2"><section class="panel"><div class="ph"><div><small>CAPABILITY SURFACE</small><h3>What ChatGPT can inspect</h3></div><b class="count">'+caps.length+'</b></div>'+caps.map(function(x){return '<div class="data-row"><span class="dot '+(active?'live':'')+'"></span><div class="grow"><strong>'+esc(x[0])+'</strong><small>'+esc(x[2])+'</small></div><b class="mono">'+esc(x[1])+'</b></div>'}).join('')+'</section>'+
 '<section class="panel"><div class="ph"><div><small>SECURITY MODEL</small><h3>Independent local gates</h3></div></div><div class="notice-grid"><div><b>1</b><p><strong>System Control</strong> governs bounded native observation. Windows, macOS and Linux privacy controls remain enforced by the operating system.</p></div><div><b>2</b><p><strong>Terminal Policy</strong> remains a separate owner-controlled gate for command execution. System Control never implies shell authority.</p></div><div><b>3</b><p>ForgeLink does not bypass UAC, TCC, SIP, POSIX permissions, SELinux, AppArmor, credential stores or private keys.</p></div></div><div class="actions"><button class="ghost" data-nav="terminal">Configure Terminal →</button><button class="ghost" data-nav="tools">Inspect live tools →</button></div></section></div>'+
 '<section class="panel"><div class="ph"><div><small>ROUTING MODEL</small><h3>Detect host → choose native adapter → enforce owner gate → verify</h3></div></div><div class="flow"><span>Windows / macOS / Linux</span><i>→</i><span>Native capability adapter</span><i>→</i><span>Owner-approved gate</span><i>→</i><span>Bounded result</span></div><p class="muted">Windows keeps its specialized legacy tools for compatibility. macOS and Linux use the same system_* contract with platform-native implementations and explicit unsupported-capability reporting.</p></section>';
}

function terminal(){
 var t=state.telemetry||{},jobs=t.jobs||[],running=jobs.filter(function(x){return x.status==='running'}),sv=state.server||{};
 return '<div class="page-hero"><div><small class="eyebrow">Terminal</small><h2>Run commands and review background jobs.</h2><p>Use the selected terminal policy and review command or job status in one place.</p></div><div class="seg">'+['off','safe','full'].map(function(m){return '<button class="'+(state.terminalMode===m?'sel':'')+'" data-term="'+m+'">'+m.toUpperCase()+'</button>'}).join('')+'</div></div><div class="stats">'+stat('POLICY',(sv.terminalMode||'off').toUpperCase(),'execution gate','amber')+stat('RUNNING',running.length,'live jobs','green')+stat('RECORDS',jobs.length,'recent jobs','cyan')+stat('UPTIME',uptime(t.service&&t.service.uptimeSeconds),'backend','violet')+'</div><section class="panel terminal"><div class="term-head"><span>● ForgeLink shell</span><small>policy: '+esc(state.terminalMode)+' · live</small></div><div class="term-out" id="out"><span class="dim">Terminal ready.</span><br><span class="green">forge&gt;</span></div><div class="term-input"><input id="cmd" placeholder="Run a command…"><button class="primary" id="run">Run</button></div></section><section class="panel"><div class="ph"><div><small>JOB SUPERVISOR</small><h3>Live process activity</h3></div><b class="count">'+running.length+' running</b></div>'+(jobs.length?jobs.slice(0,20).map(function(j){return '<div class="job-row"><i class="'+(j.status==='running'?'live':'')+'"></i><div><strong>'+esc(j.kind||'job')+'</strong><small>'+esc(j.id||'')+'</small></div><b>'+esc(j.status||'unknown')+'</b><time>'+esc(j.durationMs?Math.round(j.durationMs/1000)+'s':'—')+'</time></div>'}).join(''):'<div class="empty">No jobs have been recorded.</div>')+'</section>';
}

async function loadBrowser(target,background){target=target||state.browserPath||state.roots[0];if(!target)return;captureWorkspaceScroll();var changed=target!==state.browserPath;try{var d=await api('/directory?path='+encodeURIComponent(target));state.browserPath=target;state.browserItems=d.items||[];state.browserSkipped=Number(d.skipped||0);if(changed||!background){state.selectedFile=null;state.browserPreviewScrollTop=0}if(!background)renderContent()}catch(e){if(background){state.apiError='workspace: '+e.message;state.apiOnline=false;updateChrome();return}toast(e.message,true)}}
async function previewFile(path){try{captureWorkspaceScroll();state.browserPreviewScrollTop=0;state.selectedFile=await api('/file?path='+encodeURIComponent(path));render()}catch(e){toast(e.message,true)}}
function workspace(){
 var root=state.browserPath||state.roots[0],items=state.browserItems||[];
 return '<div class="page-hero workspace-hero"><div><small class="eyebrow">Workspace</small><h2>Browse approved files and folders.</h2><p>Open approved directories and preview text files without leaving ForgeLink.</p></div><div class="actions"><button class="ghost" id="browse">Refresh</button><button class="primary" id="chooseWorkspace">＋ Add root</button></div></div><div class="stats workspace-stats">'+stat('WRITE ROOTS',state.roots.length,'approved','violet')+stat('READ ONLY',state.readOnlyRoots.length,'observation','cyan')+stat('ITEMS',items.length,'current directory','green')+stat('SKIPPED',state.browserSkipped,'locked / unavailable','amber')+'</div><section class="panel browser workspace-browser"><div class="browser-head"><div><small>ACTIVE DIRECTORY</small><strong>'+esc(root||'No approved workspace')+'</strong></div><button class="ghost" id="rootHome">ROOT</button></div><div class="browser-layout"><div class="browser-body">'+(root?(items.length?items.map(function(x){return '<button class="file-row" data-file-path="'+esc(x.path)+'" data-file-type="'+esc(x.type)+'"><span class="file-icon">'+(x.type==='directory'?'⌁':'·')+'</span><div class="grow"><strong>'+esc(x.name)+'</strong><small>'+esc(x.type==='directory'?'folder':bytes(x.size))+'</small></div><span>→</span></button>'}).join(''):'<div class="empty">Empty folder.</div>'):'<div class="empty">Add an approved workspace to begin.</div>')+'</div><div class="file-preview">'+(state.selectedFile?'<div class="ph"><div><small>FILE PREVIEW</small><h3>'+esc(state.selectedFile.path)+'</h3></div><span>'+bytes(state.selectedFile.size)+'</span></div><pre>'+esc(state.selectedFile.content||'')+'</pre>':'<div class="empty workspace-preview-empty"><strong>Select a text file.</strong><small>Its contents appear here.</small></div>')+'</div></div></section>';
}

function agents(){
 var t=state.telemetry||{},a=t.agents||[],sw=t.swarms||[],eng=t.engineering||{},wf=eng.workflows||[],web=t.webAgents||{},workers=web.workers||[],provider=web.provider||{},caps=provider.capabilities||{},automatic=caps.independentContexts===true;
 function compactId(value){var id=String(value||'');return id.length>19?id.slice(0,16)+'…':id||'—';}
 function rowMeta(parts){return parts.filter(function(part){return part!==null&&part!==undefined&&String(part).trim()!=='';}).join(' · ');}
 var workflowRows=wf.length?wf.map(function(x){
  var fullId=String(x.id||''),title=x.title||compactId(fullId)||'Workflow',status=x.status||'unknown';
  var artifacts=Number(x.artifactCount)||0,lastSwarm=x.lastSwarmStatus&&x.lastSwarmStatus!=='no swarm'?x.lastSwarmStatus:null;
  var completed=Number(x.lastTaskCounts&&x.lastTaskCounts.completed)||0;
  return '<div class="data-row agent-runtime-row"><span class="dot '+(['running','ready_for_verification','review_required'].includes(status)?'live':'')+'"></span><div class="grow"><strong title="'+esc(fullId||title)+'">'+esc(title)+'</strong><small>'+esc(rowMeta([status,artifacts+' artifact'+(artifacts===1?'':'s'),lastSwarm]))+'</small></div><b title="'+completed+' completed tasks">'+completed+' done</b></div>';
 }).join(''):'<div class="empty">No workflows</div>';
 var swarmRows=sw.length?sw.map(function(x){
  var fullId=String(x.id||''),status=x.status||'unknown',taskCount=Array.isArray(x.tasks)?x.tasks.length:Number(x.taskCount)||0;
  return '<div class="data-row agent-runtime-row"><span class="dot '+(['running','queued'].includes(status)?'live':'')+'"></span><div class="grow"><strong title="'+esc(fullId||'swarm')+'">'+esc(compactId(fullId)||'Swarm')+'</strong><small>'+esc(rowMeta([status,taskCount+' task'+(taskCount===1?'':'s')]))+'</small></div><b title="Workspace">'+esc(x.workspace||'local')+'</b></div>';
 }).join(''):'<div class="empty">No swarm runs</div>';
 var localRows=a.length?a.map(function(x){
  var fullId=String(x.id||''),label=x.label||x.role||compactId(fullId)||'Agent';
  return '<div class="data-row agent-runtime-row"><span class="dot '+((x.state==='running'||x.workerActive)?'live':'')+'"></span><div class="grow"><strong title="'+esc(fullId||label)+'">'+esc(label)+'</strong><small>'+esc(rowMeta([x.role&&x.role!==label?x.role:null,x.groupId&&x.groupId!==x.role?x.groupId:null,x.state||'unknown',x.workerActive?'worker active':null]))+'</small></div><b title="Workspace">'+esc(x.workspace||'local')+'</b></div>';
 }).join(''):'<div class="empty">No local assignments</div>';
 var webRows=workers.length?workers.map(function(worker){
  var fullId=String(worker.runId||''),label=worker.label||worker.role||'Workspace agent',stateLabel=worker.state||'launching';
  var link=worker.conversationUrl?'<a class="goal-chat-link" href="'+esc(worker.conversationUrl)+'" target="_blank" rel="noreferrer">Open chat ↗</a>':'<small>Creating conversation…</small>';
  return '<div class="data-row agent-runtime-row"><span class="dot '+(!['completed','failed','cancelled_locally'].includes(stateLabel)?'live':'')+'"></span><div class="grow"><strong title="'+esc(fullId||label)+'">'+esc(label)+'</strong><small>'+esc(rowMeta([worker.role&&worker.role!==label?worker.role:null,stateLabel,worker.task||null]))+'</small>'+link+'</div><b title="Run ID">'+esc(compactId(fullId)||'launching')+'</b></div>';
 }).join(''):'<div class="empty">No workspace agents running</div>';
 var sample=state.telemetry&&state.telemetry.timestamp;
 return '<div class="agent-runtime">'+
  '<div class="agent-runtime-summary"><span class="agent-runtime-live"><i></i>Runtime snapshot</span><span>Updated '+esc(healthAge(sample))+' ago</span></div>'+
  '<div class="agent-runtime-grid">'+
   '<section class="panel agent-runtime-card"><div class="ph"><h3>Workflows</h3><b class="count">'+wf.length+'</b></div><div class="agent-runtime-list">'+workflowRows+'</div></section>'+
   '<section class="panel agent-runtime-card"><div class="ph"><h3>Swarms</h3><b class="count">'+sw.length+'</b></div><div class="agent-runtime-list">'+swarmRows+'</div></section>'+
   '<section class="panel agent-runtime-card agent-runtime-workers"><div class="ph"><h3>Workers</h3><b class="count">'+(a.length+workers.length)+'</b></div><div class="agent-runtime-worker-columns">'+
    '<div class="agent-runtime-worker-group"><div class="agent-runtime-subhead"><span>Local assignments</span><b class="count">'+a.length+'</b></div><div class="agent-runtime-list">'+localRows+'</div></div>'+
    '<div class="agent-runtime-worker-group"><div class="agent-runtime-subhead"><span>Workspace Agents</span><span class="agent-runtime-chip '+(automatic?'ready':'')+'" title="'+esc(automatic?'Independent ChatGPT conversations are available':'Workspace Agent setup is required')+'">'+(automatic?'Parallel enabled':'Setup required')+'</span></div><div class="agent-runtime-list">'+webRows+'</div></div>'+
   '</div></section>'+
  '</div></div>';
}

function goals(){
 var t=state.telemetry||{},hasDedicatedSnapshot=Array.isArray(state.goalRooms),rooms=hasDedicatedSnapshot?state.goalRooms:(t.goalRooms||[]),summary=hasDedicatedSnapshot?(state.goalRoomStats||{}):(t.goalRoomStats||{}),active=rooms.filter(function(x){return x.status==='active'}),participants=rooms.reduce(function(n,x){return n+Number(x.participantCounts&&x.participantCounts.active||0)},0),online=rooms.reduce(function(n,x){return n+Number(x.participantCounts&&x.participantCounts.online||0)},0),open=rooms.reduce(function(n,x){return n+Number(x.taskCounts&&x.taskCounts.open||0)+Number(x.taskCounts&&x.taskCounts.claimed||0)},0);
 var sampleAt=state.goalRoomsLastSuccessAt||t.timestamp,status='';
 if(state.goalRoomsError){
  status='<section class="api-alert goal-room-alert"><div><strong>Goal Room refresh failed</strong><span>'+esc(hasDedicatedSnapshot?'Showing the last successful snapshot. '+state.goalRoomsError:state.goalRoomsError)+'</span></div><button id="retryGoalRooms">Try again</button></section>';
 }else if(state.goalRoomsLoading&&!hasDedicatedSnapshot){
  status='<section class="goal-boundary goal-room-loading"><strong>Loading Goal Rooms</strong><span>Fetching complete room, participant, task and relay state.</span></section>';
 }
 function participantChip(p){return '<span class="goal-participant '+(p.online?'online':'')+'"><i></i><strong>'+esc(p.label||p.id)+'</strong><small>'+esc((p.provider||'chatgpt')+(p.model?' · '+p.model:'')+' / '+(p.role||'member'))+'</small></span>'}
 function taskRow(x){return '<div class="goal-task"><span class="goal-task-state '+esc(x.state||'open')+'"></span><div><strong>'+esc(x.title||'Task')+'</strong><small>'+esc((x.state||'open')+(x.progress?' · '+x.progress+'%':'')+(x.targetProvider?' · assigned to '+x.targetProvider:'')+(x.summary?' · '+x.summary:''))+'</small></div><b>'+esc(x.priority||'normal')+'</b></div>'}
 function messageRow(x){return '<div class="goal-message"><div class="goal-message-meta"><strong>'+esc((x.fromLabel||'ForgeLink')+(x.fromProvider?' · '+x.fromProvider:''))+'</strong><span>'+esc((x.kind||'status').toUpperCase())+'</span><time>'+esc(fmtTime(x.createdAt))+'</time></div><p>'+esc(x.content||'')+'</p></div>'}
 function roomCard(room){
  var ps=room.participants||[],tasks=(room.tasks||[]).filter(function(x){return x.state!=='cancelled'}),messages=(room.messages||[]).slice(-12),criteria=room.acceptanceCriteria||[],counts=room.participantCounts||{};
  return '<section class="panel goal-room-card"><div class="goal-room-head"><div><div class="goal-room-title"><span class="goal-room-status '+esc(room.status||'unknown')+'"><i></i>'+esc((room.status||'unknown').toUpperCase())+'</span><small>'+esc(room.id||'')+'</small></div><h3>'+esc(room.title||room.objective||'Goal room')+'</h3><p>'+esc(room.objective||'')+'</p></div><div class="goal-votes"><strong>'+esc(String(counts.completionVotes||0))+'/'+esc(String(counts.requiredCompletionVotes||0))+'</strong><small>completion votes</small></div></div>'+(criteria.length?'<div class="goal-criteria">'+criteria.map(function(x){return '<span>'+esc(x)+'</span>'}).join('')+'</div>':'')+'<div class="goal-participants"><div class="goal-section-label"><span>JOINED AI PROVIDERS</span><b>'+ps.length+'</b></div><div class="goal-participant-list">'+(ps.length?ps.map(participantChip).join(''):'<small class="muted">No participants.</small>')+'</div></div><div class="goal-room-grid"><div class="goal-task-column"><div class="goal-section-label"><span>SHARED WORK QUEUE</span><b>'+tasks.length+'</b></div><div class="goal-task-list">'+(tasks.length?tasks.slice(0,16).map(taskRow).join(''):'<div class="goal-empty">No shared tasks yet.</div>')+'</div></div><div class="goal-message-column"><div class="goal-section-label"><span>LIVE INFORMATION RELAY</span><b>'+messages.length+'</b></div><div class="goal-message-list">'+(messages.length?messages.map(messageRow).join(''):'<div class="goal-empty">Waiting for joined chats to relay findings.</div>')+'</div></div></div><div class="goal-room-foot"><span>Durable across restarts</span><span>Host-controlled AI turns</span><span>Updated '+esc(healthAge(room.updatedAt))+' ago</span></div></section>';
 }
 return '<div class="page-hero goal-hero"><div><small class="eyebrow">Cross-provider collaboration</small><h2>AI Mesh connects your models on one mission.</h2><p>Watch connected AI clients exchange findings, claim provider-matched work and verify results together through ForgeLink.</p></div><div class="hero-status '+(active.length?'good':'')+'"><i></i><div><strong>'+active.length+' ACTIVE ROOMS · '+online+' AI HOSTS ONLINE</strong><small>live sample '+healthAge(sampleAt)+' ago</small></div></div></div><div class="stats">'+stat('ACTIVE GOALS',active.length,rooms.length+' durable rooms','violet')+stat('AI WORKERS',participants,online+' online now','cyan')+stat('OPEN WORK',open,'open + claimed tasks','amber')+stat('COMPLETED',summary.completed||0,'goal rooms','green')+'</div>'+status+'<section class="goal-boundary"><strong>Persistent coordination, host-controlled turns</strong><span>ForgeLink persists coordination and keeps the local bridge alive. Every AI client must join explicitly, and its host controls when it receives another model turn.</span></section><div class="goal-room-list">'+(rooms.length?rooms.map(roomCard).join(''):(state.goalRoomsError?'<section class="panel goal-empty-state"><strong>Goal Rooms are temporarily unavailable.</strong><p>Retry when the local dashboard service is reachable.</p></section>':'<section class="panel goal-empty-state"><strong>No AI Mesh rooms yet.</strong><p>Create a room with <span class="mono">ai_mesh_create</span>, then connect other AI hosts with <span class="mono">ai_mesh_join</span>.</p></section>'))+'</div>';
}

function events(){
 var ev=state.events.length?state.events.slice().reverse():(state.telemetry&&state.telemetry.recentEvents||[]).slice().reverse();
 return '<div class="page-hero"><div><small class="eyebrow">Live events</small><h2>Runtime activity as it happens.</h2><p>Recent backend events appear here in real time and remain available for the current session.</p></div><div class="actions"><span class="live-badge"><i></i> STREAM '+(state.events.length?'ACTIVE':'WAITING')+'</span><button class="ghost" id="clear">Clear local buffer</button></div></div><div class="stats">'+stat('BUFFERED',state.events.length,'client events','cyan')+stat('SERVER RECENT',(state.telemetry&&state.telemetry.recentEvents||[]).length,'backend history','violet')+stat('LAST EVENT',ev[0]?fmtTime(ev[0].timestamp):'—','local time','green')+stat('SAMPLE AGE',healthAge(state.telemetry&&state.telemetry.timestamp),'telemetry','amber')+'</div><section class="panel events-panel"><div class="event-head"><span class="green">● LIVE STREAM</span><span>Newest first</span></div>'+(ev.length?ev.map(eventRow).join(''):'<div class="empty">Waiting for events from the execution plane.</div>')+'</section>';
}
function logs(){
 var errors=state.logs.filter(function(x){return /error|fatal|exception|failed/i.test(x)}).length,warns=state.logs.filter(function(x){return /warn/i.test(x)}).length;
 return '<div class="page-hero"><div><small class="eyebrow">Logs & diagnostics</small><h2>Review service health and logs.</h2><p>Check service health, error counts and redacted server output.</p></div><button class="ghost" id="reloadLogs">Refresh logs</button></div><div class="stats">'+stat('LINES',state.logs.length,'server.log','cyan')+stat('ERRORS',errors,'matched lines','red')+stat('WARNINGS',warns,'matched lines','amber')+stat('RUNTIME',(state.runtime&&state.runtime.state)||'stopped','actual state','green')+'</div><div class="grid-2"><section class="panel"><div class="ph"><div><small>HEALTH CHECKS</small><h3>Service diagnostics</h3></div></div>'+diagnosticRows()+'</section><section class="panel log"><div class="log-head"><span>server.log · redacted</span><small>'+state.logs.length+' lines</small></div><pre>'+esc(state.logs.join('\\n')||'No log lines available.')+'</pre></section></div>';
}
function diagnosticRows(){var s=state.server||{},r=state.runtime||{};var rows=[['MCP server',s.server==='online',s.server||'offline'],['Dashboard',!!s.dashboardPort,s.dashboardPort?':'+s.dashboardPort:'offline'],['Tunnel',s.tunnel==='ready',s.tunnel||'not ready'],['Terminal',!!s.terminalEnabled,s.terminalMode||'disabled'],['System Control',(s.systemControlMode||'off')!=='off',s.systemControlMode||'off'],['Runtime health',!!(r.backend&&r.backend.healthy),r.backend&&r.backend.healthy?'healthy':'offline']];return rows.map(function(x){return '<div class="diag-row"><i class="'+(x[1]?'good':'bad')+'"></i><div class="grow"><strong>'+esc(x[0])+'</strong><small>'+esc(x[2])+'</small></div><b>'+esc(x[1]?'PASS':'FAIL')+'</b></div>'}).join('')}

function newConnection(){
  state.connectionEditor={id:'',name:'',tunnelId:'',enabled:true};
  render();
  requestAnimationFrame(function(){document.querySelector('#conn-name')?.focus()});
}
function editConnection(id){
  var c=(state.config&&state.config.connections||[]).find(function(x){return x.id===id});
  if(!c)return;
  state.connectionEditor={id:c.id,name:c.name||'',tunnelId:c.tunnelId||'',enabled:c.enabled!==false};
  render();
  requestAnimationFrame(function(){document.querySelector('#conn-name')?.focus()});
}
function cancelConnection(){
  state.connectionEditor=null;
  state.pendingRuntimeStart=false;
  render();
}
async function saveConnectionProfile(){
  var ed=state.connectionEditor||{};
  var name=document.querySelector('#conn-name')?.value.trim()||'';
  var tunnelId=document.querySelector('#conn-tid')?.value.trim()||'';
  var apiKey=document.querySelector('#conn-key')?.value||'';
  if(!name)return toast('Account label is required.',true);
  if(!tunnelId)return toast('Tunnel ID is required.',true);
  if(!ed.id&&!apiKey.trim())return toast('Runtime API key is required for a new connection.',true);
  try{
    var payload={id:ed.id||undefined,name:name,tunnelId:tunnelId,apiKey:apiKey,enabled:ed.enabled!==false};
    var r=await bridge.saveConnection(payload);
    if(!r.ok)throw Error(r.error||'Could not save the connection.');
    var shouldStart=state.pendingRuntimeStart;
    state.connectionEditor=null;
    state.pendingRuntimeStart=false;
    await refresh();
    toast(ed.id?'Connection updated.':'Connection added.');
    if(shouldStart){
      var b=await bridge.start();
      if(!b.ok)throw Error(b.error||'ForgeLink could not start.');
      state.runtime=b.status;
      await refresh();
    }
  }catch(e){toast(e.message,true)}
}

function safety(){
 var s=state.server&&state.server.safety||state.telemetry&&state.telemetry.service&&state.telemetry.service.safety||{},events=state.safetyEvents||[],tripped=!!s.tripped;
 var autoMode=state.automationMode||s.automationMode||'off',autoActive=autoMode==='headless';
 var cards='<div class="stats">'+stat('AUTOMATION',autoActive?'HEADLESS':'OFF',autoActive?'autonomous headless tasks':'disabled',autoActive?'cyan':'amber')+stat('UI MUTATION','OFF','hard-disabled remotely')+stat('TERMINAL','FULL HEADLESS','shell without UI control')+stat('RECENT DENIALS',s.recentDenials||0,'last safety window')+stat('CIRCUIT BREAKER',tripped?'TRIPPED':'READY',tripped?(s.tripReason||'remote mutation blocked'):'monitoring active')+'</div>';
 var eventRows=events.length?events.slice().reverse().slice(0,20).map(function(e){return '<div class="data-row"><span class="dot '+(e.type==='denied'||e.type==='trip'?'':'live')+'"></span><div class="grow"><strong>'+esc((e.type||'event').toUpperCase()+(e.ruleId?' · '+e.ruleId:''))+'</strong><small>'+esc(e.reason||e.safeAlternative||'Safety policy event')+'</small></div><b>'+esc(fmtTime(e.at))+'</b></div>'}).join(''):'<div class="empty">No recent blocked actions.</div>';
 return '<div class="intro"><div><small>Safety</small><h2>Headless-first protection.</h2><p>ForgeLink blocks remote keyboard, mouse, focus, browser/settings navigation and policy escapes below the model layer.</p></div><div class="safety-hero-actions"><div class="seg"><button class="'+(autoMode==='off'?'sel':'')+'" data-automation-mode="off">AUTOMATION OFF</button><button class="'+(autoMode==='headless'?'sel':'')+'" data-automation-mode="headless">AUTOMATION HEADLESS</button></div><span class="overview-health-pill '+(tripped?'bad':'good')+'"><i></i>'+(tripped?'TRIPPED':'PROTECTED')+'</span></div></div>'+cards+'<div class="grid-2"><section class="panel"><div class="ph"><div><small>ACTIVE POLICY</small><h3>Remote mutation controls</h3></div></div><div class="kv-list">'+kv('Automation mode',autoMode.toUpperCase())+kv('Headless background',state.headlessBackground?'ENABLED':'DISABLED')+kv('UI automation',s.uiAutomationMode||'off')+kv('Terminal semantics',s.terminalSemanticMode||'full_headless')+kv('Headless policy',s.policy||'headless-first')+kv('Trip reason',s.tripReason||'None')+'</div><div class="actions safety-actions"><button class="ghost danger" id="tripSafety">Emergency stop remote mutations</button>'+(tripped?'<button class="primary" id="resetSafety">Reset safety trip</button>':'')+'</div></section><section class="panel"><div class="ph"><div><small>LIMITS</small><h3>Loop and abuse protection</h3></div></div><div class="kv-list">'+kv('High-risk actions / 5 min',s.limits&&s.limits.highRiskActionsPer5Minutes||'—')+kv('Identical actions / 30 sec',s.limits&&s.limits.identicalActionsPer30Seconds||'—')+kv('Denials before trip / 60 sec',s.limits&&s.limits.denialsBeforeTripPer60Seconds||'—')+kv('Recent high-risk actions',s.recentHighRiskActions||0)+'</div></section></div><section class="panel"><div class="ph"><div><small>SAFETY EVENTS</small><h3>Recent redacted decisions</h3></div><button class="ghost" id="refreshSafety">Refresh</button></div>'+eventRows+'</section>';
}

function permissionExpiry(value){
 var numeric=Number(value),t=Number.isFinite(numeric)&&numeric>100000000000?numeric:Date.parse(value||'');
 if(!Number.isFinite(t))return '';
 var ms=t-Date.now();if(ms<=0)return 'Expired';
 var minutes=Math.ceil(ms/60000);return minutes<60?'Expires in '+minutes+'m':'Expires '+new Date(t).toLocaleString();
}
function permissionPanel(){
 var p=state.permissions;
 if(!p)return '<section class="panel permissions-panel"><div class="ph"><div><small>CHATGPT PERMISSIONS</small><h3>Effective local access</h3></div><span class="secure">loading…</span></div><div class="permission-empty">Loading permissions…</div></section>';
 var f=p.folders||{},rw=f.readWrite||[],ro=f.readOnly||[],temp=f.temporary||[],rows=[],permanentCount=rw.length+ro.length;
 function folderRow(root,access,temporary,grantId,expiresAt){
  var write=access==='read_write',detail=temporary?(permissionExpiry(expiresAt)||'Temporary grant'):(permanentCount===1?'Required baseline · add another workspace before removing':'Saved grant');
  var revoke=temporary||permanentCount>1?'<button class="ghost danger permission-revoke" data-revoke-permission data-permission-kind="folder" '+(grantId?'data-permission-grant="'+esc(encodeURIComponent(grantId))+'"':'data-permission-path="'+esc(encodeURIComponent(root))+'"')+' data-permission-label="'+esc(encodeURIComponent(root))+'">Revoke</button>':'<button class="ghost permission-revoke" disabled>Required</button>';
  rows.push('<div class="permission-card"><span class="permission-icon">'+icon('folder')+'</span><div class="permission-copy"><div class="permission-title"><strong>Folder access</strong><span class="permission-level '+(write?'write':'read')+'">'+(write?'READ & WRITE':'READ ONLY')+'</span><span class="permission-tenure">'+(temporary?'Temporary':'Persistent')+'</span></div><div class="permission-scope mono">'+esc(root)+'</div><small>'+esc(detail)+'</small></div>'+revoke+'</div>');
 }
 rw.forEach(function(root){folderRow(root,'read_write',false,null,null)});
 ro.forEach(function(root){folderRow(root,'read',false,null,null)});
 temp.forEach(function(g){folderRow(g.root,g.access,true,g.grantId,g.expiresAt)});
 var t=p.terminal||{};if(t.mode&&t.mode!=='off'){rows.push('<div class="permission-card"><span class="permission-icon terminal">'+icon('terminal')+'</span><div class="permission-copy"><div class="permission-title"><strong>Terminal access</strong><span class="permission-level write">'+esc(t.mode==='full'?'FULL HEADLESS':'GUARDED')+'</span><span class="permission-tenure">'+(t.leaseExpiresAt?'Temporary':'Persistent')+'</span></div><div class="permission-scope">Command execution on this PC</div><small>'+esc(t.leaseExpiresAt?(permissionExpiry(t.leaseExpiresAt)||'Temporary lease'):'Saved local policy')+'</small></div><button class="ghost danger permission-revoke" data-revoke-permission data-permission-kind="terminal" data-permission-label="Terminal access">Revoke</button></div>');}
 var w=p.windows||{};if(w.mode&&w.mode!=='off'){rows.push('<div class="permission-card"><span class="permission-icon windows">'+icon('monitor')+'</span><div class="permission-copy"><div class="permission-title"><strong>Windows Control</strong><span class="permission-level '+(w.mode==='full'?'write':'read')+'">'+esc(w.mode.toUpperCase())+'</span><span class="permission-tenure">'+(w.leaseExpiresAt?'Temporary':'Persistent')+'</span></div><div class="permission-scope">Windows observation and owner-controlled actions</div><small>'+esc(w.leaseExpiresAt?(permissionExpiry(w.leaseExpiresAt)||'Temporary lease'):'Saved local policy')+'</small></div><button class="ghost danger permission-revoke" data-revoke-permission data-permission-kind="windows" data-permission-label="Windows Control">Revoke</button></div>');}
 var m=p.maintenance||{};if(m.active){rows.push('<div class="permission-card"><span class="permission-icon maintenance">'+icon('shield')+'</span><div class="permission-copy"><div class="permission-title"><strong>Protected-source maintenance</strong><span class="permission-level write">WRITE</span><span class="permission-tenure">Temporary</span></div><div class="permission-scope">ForgeLink runtime and security source</div><small>'+esc(permissionExpiry(m.expiresAt)||'Approved maintenance window')+'</small></div><button class="ghost danger permission-revoke" data-revoke-permission data-permission-kind="maintenance" data-permission-label="Protected-source maintenance">Revoke</button></div>');}
 return '<section class="panel permissions-panel"><div class="ph"><div><small>CHATGPT PERMISSIONS</small><h3>'+rows.length+' active permission'+(rows.length===1?'':'s')+' available to ChatGPT</h3><p>Live effective access. Revoking here immediately removes that authority from connected ChatGPT sessions.</p></div><div class="permission-head-actions"><span class="secure">live · 1.5s</span><button class="ghost" id="refreshPermissions">Refresh</button></div></div><div class="permission-list">'+(rows.length?rows.join(''):'<div class="permission-empty">No active local permissions.</div>')+'</div></section>';
}

function settings(){
 var c=state.config||{},cs=Array.isArray(c.connections)?c.connections:[],ed=state.connectionEditor;
 var safety=state.server&&state.server.safety||state.telemetry&&state.telemetry.service&&state.telemetry.service.safety||{};
 var safetyState=safety.tripped?'TRIPPED':'PROTECTED';
 var maintenance=state.maintenance||{},maintenanceActive=maintenance.enabled===true,maintenanceRemaining=maintenanceActive?Math.max(1,Math.ceil((maintenance.remainingMs||0)/60000)):0;
 var maintenancePanel='<section class="panel setting"><div><small>PROTECTED SOURCE MAINTENANCE</small><h3>'+(maintenanceActive?'Maintenance window active':'Protected files are remote read-only')+'</h3><p>'+(maintenanceActive?'Protected ForgeLink runtime/security source can be changed for about '+maintenanceRemaining+' more minute'+(maintenanceRemaining===1?'':'s')+'. The backend will restart automatically when the window closes.':'When protected-source work is required, ForgeLink asks for your approval inside ChatGPT. This desktop app does not enable maintenance; it only enforces or disables an approved window.')+'</p></div>'+(maintenanceActive?'<button class="ghost danger" id="toggleMaintenance">Disable now</button>':'<span class="secure">Approve in ChatGPT</span>')+'</section>';
 var headlessAutomationPanel='<section class="panel setting"><div><small>HEADLESS AUTOMATION</small><div class="setting-title-row"><h3>Allow autonomous headless task and subagent execution</h3><span class="setting-pill '+(state.automationMode==='headless'?'good':'off')+'">'+(state.automationMode==='headless'?'HEADLESS':'OFF')+'</span></div><p class="setting-desc">Enables autonomous background tasks, terminal workflows, and subagents. Invasive synthetic UI manipulation (mouse, keyboard, window focus) remains fail-closed.</p></div><button class="toggle '+(state.automationMode==='headless'?'on':'')+'" data-toggle="headless-automation"><i></i></button></section>';
 var headlessBackgroundPanel='<section class="panel setting"><div><small>HEADLESS BACKGROUND</small><div class="setting-title-row"><h3>Keep automation running silently when window is closed</h3><span class="setting-pill '+(state.headlessBackground?'good':'off')+'">'+(state.headlessBackground?'ACTIVE':'INACTIVE')+'</span></div><p class="setting-desc">When enabled, closing the ForgeLink window hides the application to the background so headless jobs and tunnels continue uninterrupted.</p></div><button class="toggle '+(state.headlessBackground?'on':'')+'" data-toggle="headless-background"><i></i></button></section>';
 var safetyPanel='<section class="panel safety-panel"><div class="ph"><div><small>MODEL & TOOL SAFETY</small><h3>Headless-first protection</h3></div><span class="overview-health-pill '+(safety.tripped?'bad':'good')+'"><i></i>'+safetyState+'</span></div><div class="safety-grid"><div><span>UI automation</span><b>OFF</b><small>Keyboard, mouse, focus and browser UI mutation blocked</small></div><div><span>Terminal semantics</span><b>FULL HEADLESS</b><small>Shell allowed; UI/input/policy escapes blocked</small></div><div><span>Recent denials</span><b>'+esc(safety.recentDenials||0)+'</b><small>Repeated unsafe actions trip the circuit breaker</small></div><div><span>Trip reason</span><b class="safety-reason">'+esc(safety.tripReason||'None')+'</b><small>Reset is local-only and requires confirmation</small></div></div><div class="actions safety-actions"><button class="ghost danger" id="tripSafety">Emergency stop remote mutations</button>'+(safety.tripped?'<button class="primary" id="resetSafety">Reset safety trip</button>':'')+'</div></section>';
 function connectionCard(x){
   var rt=x.runtime||{},live=rt.state==='running',busy=rt.state==='starting',fresh=live&&rt.checkedAt&&Date.now()-Date.parse(rt.checkedAt)<5000;
   var status=live?(fresh?'LIVE':'STALE'):busy?'STARTING':'OFFLINE';
   return '<div class="connection-card"><div class="connection-main"><div class="connection-icon '+(fresh?'pulse':'')+'">'+(live?'●':'○')+'</div><div class="connection-info"><div class="connection-title"><strong>'+esc(x.name)+'</strong><span class="connection-status '+(live&&fresh?'live':busy?'busy':'')+'">'+status+'</span></div><div class="connection-meta"><span>tunnel</span><b class="mono">'+esc(x.tunnelIdMasked||x.tunnelId||'Not configured')+'</b><span>health '+esc(x.healthPort||'—')+'</span><span>check '+healthAge(rt.checkedAt)+'</span></div><small>'+ (x.enabled!==false?'Enabled':'Disabled') +' · '+(x.hasRuntimeKey===false?'API key required':'API key encrypted locally')+'</small></div></div><div class="connection-actions"><button class="ghost" data-edit-connection="'+esc(x.id)+'">Edit</button><button class="toggle '+(x.enabled!==false?'on':'')+'" data-connection-toggle="'+esc(x.id)+'"><i></i></button><button class="ghost danger" data-delete-connection="'+esc(x.id)+'">Remove</button></div></div>';
 }
 var list=cs.length?cs.map(connectionCard).join(''):'<div class="empty">No Secure Tunnel profiles yet. Use AI Connectors for keyless OAuth, or add a Secure Tunnel profile below.</div>';
 var editor=ed?'<section class="panel connection-editor"><div class="ph"><div><small>'+(ed.id?'EDIT SECURE TUNNEL':'ADD SECURE TUNNEL')+'</small><h3>'+(ed.id?'Update this Secure Tunnel profile':'Save another Secure Tunnel profile')+'</h3></div><span class="secure">key encrypted</span></div><div class="form"><label>Account label<input id="conn-name" value="'+esc(ed.name||'')+'" placeholder="e.g. Personal ChatGPT"></label><label>Tunnel ID<input id="conn-tid" value="'+esc(ed.tunnelId||'')+'" placeholder="tunnel_…"></label><label>Runtime API key<input id="conn-key" type="password" value="" placeholder="'+(ed.id?'Leave blank to keep the saved key':'sk-…')+'"></label><label>Connection role<input value="Shared MCP backend · independent tunnel" disabled></label></div><p class="connection-note">Each saved profile has its own OpenAI tunnel ID and encrypted runtime key. All enabled profiles connect to the same local MCP endpoint: <span class="mono">127.0.0.1:24024/mcp</span>.</p><div class="actions"><button class="primary" id="save-connection">Save profile</button><button class="ghost" id="cancel-connection">Cancel</button></div></section>':'';
  return '<div class="intro"><div><small>Settings</small><h2>Connections and startup.</h2><p>Manage ForgeLink connector modes, local service behavior and startup preferences.</p></div><div class="actions"><button class="ghost" data-nav="connectors">AI Connectors · keyless OAuth →</button><button class="primary" id="add-connection">＋ Add Secure Tunnel</button></div></div>'+safetyPanel+'<div class="settings">'+maintenancePanel+headlessAutomationPanel+headlessBackgroundPanel+'<section class="panel setting"><div><small>RUNTIME</small><h3>Start or stop the MCP backend and all enabled tunnels.</h3></div><button class="toggle '+(state.runtime&&['running','degraded'].includes(state.runtime.state)?'on':'')+'" data-toggle="runtime"><i></i></button></section><section class="panel setting"><div><small>LAUNCH AT LOGIN</small><h3>Launch ForgeLink automatically when you sign in.</h3></div><button class="toggle '+(c.launchAtLogin?'on':'')+'" data-toggle="login"><i></i></button></section></div><section class="panel connections-panel"><div class="ph"><div><small>OPENAI SECURE MCP TUNNELS</small><h3>'+cs.length+' saved tunnel profile'+(cs.length===1?'':'s')+'</h3></div><span class="secure">Optional · API key required</span></div><div class="connection-list">'+list+'</div></section>'+permissionPanel()+editor+'<div class="two"><section class="panel"><small>SHARED MCP ENDPOINT</small><h3>One shared local service</h3><div class="kv"><span>Endpoint</span><b class="mono">localhost:'+(state.server&&state.server.port||24024)+'/mcp</b></div><div class="kv"><span>Active tunnels</span><b>'+Object.values(state.runtime&&state.runtime.connections||{}).filter(function(x){return x.state==='running'}).length+'</b></div><div class="actions"><button class="ghost" id="choose2">Choose workspace folders</button><button class="ghost" data-nav="access">Access policy →</button></div></section><section class="panel"><small>POLICY</small><h3>Terminal / Windows Control</h3><p class="big">'+state.terminalMode.toUpperCase()+' / '+state.systemControlMode.toUpperCase()+'</p><div class="actions"><button class="ghost" data-nav="terminal">Terminal →</button><button class="ghost" data-nav="system">Windows →</button></div></section></div>';
}


function connectors(){
  var runtime=state.universalConnector||{};
  var endpoint=state.connectorEndpointUserEdited?(state.connectorEndpoint||LOCAL_MCP_ENDPOINT):(runtime.endpoint||state.connectorEndpoint||LOCAL_MCP_ENDPOINT);
  var running=runtime.running===true,starting=runtime.starting===true||state.universalConnectorWorking===true;
  var autoStart=runtime.autoStart!==false;
  var temporaryEndpoint=runtime.endpointStability==='temporary'||/\.trycloudflare\.com(?:\/|$)/i.test(runtime.publicUrl||runtime.endpoint||'');
  var statusLabel=starting?'CONNECTING':running?(temporaryEndpoint?'LEGACY TEMPORARY':'STABLE HTTPS · ONLINE'):runtime.endpoint?(temporaryEndpoint?'TEMPORARY URL · OFFLINE':'STABLE URL · OFFLINE'):runtime.supported===false?'UNAVAILABLE ON THIS HOST':'NOT CONFIGURED';
  var statusText=running?(temporaryEndpoint?'A legacy temporary tunnel is active. The managed build replaces customer tunnel setup with an installation URL.':'This installation is connected to its managed relay. Its URL remains assigned when ForgeLink restarts.'):starting?'ForgeLink is connecting this installation to the managed relay and verifying OAuth discovery.':runtime.endpoint?(temporaryEndpoint?'A legacy temporary endpoint is detected.':'This installation keeps the same URL; ForgeLink reconnects this PC automatically when the desktop starts.'):runtime.error||'The managed relay address is not available in this build.';
  var credentialPanel=state.universalConnectorCredential?'<div class="connector-secret-row"><div><small>OAUTH LOGIN PASSWORD</small><code>'+esc(state.universalConnectorCredential)+'</code></div><button class="ghost" data-copy-connector="universal-password">Copy password</button><button class="ghost" id="hide-universal-credential">Hide</button></div>':'';
  var cards=CONNECTOR_PLATFORMS.map(function(platform){
    var profile=null,error='';
    try{profile=buildConnectorProfile(platform.id,endpoint)}catch(e){error=e.message||'Endpoint is not compatible with this client.'}
    var value=profile?profile.value:'Enter a public HTTPS endpoint with OAuth enabled to generate this profile.';
    var clientState=(state.universalClients||{})[platform.id]||{};
    var managed=platform.managedLocally===true;
    var manageLabel=state.universalClientWorking===platform.id?'Working…':clientState.configured?'Disconnect':clientState.conflict?'Name conflict':'Connect on this PC';
    var manageButton=managed?'<button class="ghost" data-manage-connector="'+esc(platform.id)+'" '+(state.universalClientWorking||clientState.conflict?'disabled':'')+'>'+manageLabel+'</button>':'';
    var helpText=error||clientState.error||(clientState.conflict?'A different "forgelink" entry already exists in this config file. Rename it first; ForgeLink will not overwrite it.':clientState.configured?'Configured on this PC · authorize in the client if prompted.':platform.setup);
    return '<section class="connector-card"><div class="connector-card-head"><div class="connector-card-brand"><span class="account-logo-wrap sm account-logo-'+esc(platformToProviderId(platform.id))+'">'+providerLogo(platform.id)+'</span><div><span class="connector-platform-kind">'+esc(platform.category)+'</span><h3>'+esc(platform.name)+'</h3></div></div><span class="connector-badge '+(platform.requiresPublicHttps?'remote':'local')+'">'+esc(platform.badge)+'</span></div><p>'+esc(platform.description)+'</p><div class="connector-code-head"><span>'+esc(profile?profile.format:'Setup required')+'</span><div class="connector-code-actions">'+manageButton+'<button class="ghost" data-copy-connector="'+esc(platform.id)+'" '+(profile?'':'disabled')+'>Copy setup</button></div></div><pre class="connector-code" id="connector-preview-'+esc(platform.id)+'">'+esc(value)+'</pre><div class="connector-card-foot '+((error||clientState.error||clientState.conflict)?'connector-error':'')+'" id="connector-help-'+esc(platform.id)+'">'+esc(helpText)+'</div></section>';
  }).join('');
  return '<div class="connector-catalog-page"><div class="page-hero connector-hero"><div><small class="eyebrow">Universal connector hub</small><h2>One ForgeLink. Every compatible AI.</h2><p>Use one MCP capability layer for your local files, projects and approved computer operations. Pick a client to generate its setup, with no AI-provider API key embedded in the configuration.</p></div><div class="hero-status good"><i></i><div><strong>SHARED CORE</strong><small>One endpoint · one local policy engine</small></div></div></div>'+
  '<section class="connector-runtime-panel"><div class="connector-runtime-main"><div><small class="eyebrow">PUBLIC MCP ENDPOINT</small><h3>Universal connection runtime</h3><p>'+esc(statusText)+'</p><div class="connector-runtime-meta"><span>Workspace scope</span><code>'+esc(runtime.root||'Choose a workspace folder in Settings')+'</code><span>Transport</span><code>HTTPS + OAuth</code></div>'+(runtime.endpoint?'<div class="connector-live-endpoint"><span>'+(temporaryEndpoint?'CURRENT ENDPOINT':'STABLE ENDPOINT')+'</span><code>'+esc(runtime.endpoint)+'</code><button class="ghost" data-copy-connector="endpoint">Copy URL</button></div>':'')+credentialPanel+'</div><div class="connector-runtime-actions"><span class="connector-runtime-badge '+(running?'live':starting?'busy':'')+'"><i></i>'+esc(statusLabel)+'</span><button class="primary" id="universal-connector-toggle" '+(starting||runtime.supported===false?'disabled':'')+'>'+(starting?'Starting…':running?'Stop public endpoint':'Start public endpoint')+'</button><button class="ghost" id="universal-connector-reveal" '+(runtime.localServiceRunning?'':'disabled')+'>'+(state.universalConnectorCredential?'OAuth password shown':'Reveal OAuth password')+'</button></div></div><div class="connector-runtime-settings"><div><div><strong>Start with ForgeLink</strong><small>Automatically start the secure endpoint when ForgeLink opens.</small></div><button class="toggle '+(autoStart?'on':'')+'" id="universal-connector-autostart" aria-label="Toggle connector auto-start"><i></i></button></div><small class="connector-caution">'+(temporaryEndpoint?'A legacy Quick Tunnel can change after restart. The managed ForgeLink build migrates it to a per-installation URL.':'This URL is assigned to this installation and reconnects automatically. No customer-owned domain, Cloudflare login, or tunnel token is required.')+' The OAuth password is never shown in status responses.</small></div></section>'+
  connectedAccountsSection(false)+
  '<section class="connector-stable-config"><div class="connector-section-heading"><div><small>INCLUDED WITH INSTALLATION</small><h3>Stable URL, no customer setup</h3><p>ForgeLink automatically assigns this installation a unique HTTPS address and reconnects when the desktop starts.</p></div><span class="connector-live-pill">Managed HTTPS</span></div><p class="connector-config-note">No customer-owned domain, Cloudflare account, or tunnel token is required. The installation identity is saved locally and remains the same across restarts and upgrades.</p></section>'+
  '<section class="connector-endpoint-panel"><div class="connector-section-heading"><div><small>STEP 1 · CHOOSE ENDPOINT</small><h3>Where should the client connect?</h3><p>Local clients can use loopback. Remote web clients need a public HTTPS URL and ForgeLink OAuth.</p></div><span class="connector-live-pill">MCP · /mcp</span></div><label class="connector-endpoint-label" for="connector-endpoint">ForgeLink MCP endpoint</label><div class="connector-endpoint-row"><input id="connector-endpoint" spellcheck="false" autocomplete="url" value="'+esc(endpoint)+'" placeholder="https://your-host.example/mcp"><button class="ghost" id="use-local-connector-endpoint">Use local</button><button class="primary" data-copy-connector="endpoint">Copy URL</button></div><div class="connector-endpoint-foot"><span>Local service</span><code>http://127.0.0.1:24024/mcp</code><span>Remote requires HTTPS + OAuth</span></div></section>'+
  '<section class="connector-keyless-panel"><div class="connector-keyless-icon">'+icon('shield')+'</div><div class="connector-keyless-copy"><small>KEYLESS REMOTE SETUP</small><h3>Connect ChatGPT without an OpenAI runtime API key</h3><p>ForgeLink already includes an OAuth-enabled server mode for HTTPS connections. Use the managed endpoint controls above to start or stop the tunnel. When it is ready, copy the live HTTPS URL from the runtime panel and paste it into your client settings.</p><small class="connector-caution">Each ForgeLink installation receives its own stable relay URL. The local OAuth and ForgeLink permission checks remain enabled; never expose MCP with authentication disabled.</small></div></section>'+
  '<div class="connector-grid">'+cards+'</div>'+
  '<section class="connector-principles"><div><span class="connector-principle-icon">'+icon('grid')+'</span><div><strong>Shared capabilities</strong><small>Connectors target the same MCP service instead of duplicating tools.</small></div></div><div><span class="connector-principle-icon">'+icon('id')+'</span><div><strong>No provider API keys in config</strong><small>OAuth authorizes remote access; generated snippets never include credentials.</small></div></div><div><span class="connector-principle-icon">'+icon('shield')+'</span><div><strong>Local policy remains authoritative</strong><small>Each tool invocation still passes through ForgeLink access and safety controls.</small></div></div></section></div>';
}

function refreshConnectorPreviews(){
  var input=document.querySelector('#connector-endpoint');
  if(input)state.connectorEndpoint=input.value;
  var endpoint=state.connectorEndpoint||LOCAL_MCP_ENDPOINT;
  CONNECTOR_PLATFORMS.forEach(function(platform){
    var code=document.querySelector('#connector-preview-'+platform.id);
    var help=document.querySelector('#connector-help-'+platform.id);
    var button=document.querySelector('[data-copy-connector="'+platform.id+'"]');
    try{
      var profile=buildConnectorProfile(platform.id,endpoint);
      if(code)code.textContent=profile.value;
      if(help){var client=(state.universalClients||{})[platform.id]||{};help.textContent=client.error||(client.conflict?'A different "forgelink" entry already exists in this config file. Rename it first; ForgeLink will not overwrite it.':client.configured?'Configured on this PC · authorize in the client if prompted.':platform.setup);help.classList.toggle('connector-error',!!(client.error||client.conflict))}
      if(button)button.disabled=false;
    }catch(error){
      if(code)code.textContent='Enter a public HTTPS endpoint with OAuth enabled to generate this profile.';
      if(help){help.textContent=error.message||'Endpoint is not compatible with this client.';help.classList.add('connector-error')}
      if(button)button.disabled=true;
    }
  });
}

async function copyConnectorValue(id){
  try{
    var value='';
    if(id==='quick-command')value=QUICK_PUBLIC_COMMAND;
    else if(id==='endpoint')value=normalizeMcpEndpoint(state.connectorEndpoint||LOCAL_MCP_ENDPOINT);
    else if(id==='universal-password'){if(!state.universalConnectorCredential)throw Error('Reveal the OAuth password first.');value=state.universalConnectorCredential;}
    else value=buildConnectorProfile(id,state.connectorEndpoint||LOCAL_MCP_ENDPOINT).value;
    if(navigator.clipboard&&navigator.clipboard.writeText)await navigator.clipboard.writeText(value);
    else{
      var field=document.createElement('textarea');field.value=value;field.setAttribute('readonly','');field.style.position='fixed';field.style.opacity='0';document.body.appendChild(field);field.select();
      var ok=document.execCommand('copy');field.remove();if(!ok)throw Error('Clipboard access was denied by the system.');
    }
    toast(id==='universal-password'?'OAuth password copied.':id==='quick-command'?'Keyless setup command copied.':'Connector setup copied.');
  }catch(error){toast(error.message||'Could not copy this connector setup.',true)}
}

document.addEventListener('input',function(event){
  if(event.target&&event.target.id==='connector-endpoint'){
    state.connectorEndpoint=event.target.value;
    state.connectorEndpointUserEdited=true;
    refreshConnectorPreviews();
  }
});
document.addEventListener('click',function(event){
  var target=event.target;
  if(!target||!target.closest)return;
  var copyButton=target.closest('[data-copy-connector]');
  if(copyButton){if(!copyButton.disabled)copyConnectorValue(copyButton.dataset.copyConnector);return}
  var localButton=target.closest('#use-local-connector-endpoint');
  if(localButton){
    state.connectorEndpoint=LOCAL_MCP_ENDPOINT;
    state.connectorEndpointUserEdited=true;
    var input=document.querySelector('#connector-endpoint');
    if(input)input.value=LOCAL_MCP_ENDPOINT;
    refreshConnectorPreviews();
  }
});

function page(){switch(state.page){case'browser-agent':return renderBrowserStudio(state,{esc,providerLogo});case'access':return access();case'tools':return tools();case'system':return systemControlPage();case'terminal':return terminal();case'workspace':return workspace();case'connectors':return connectors();case'agents':return agents();case'goals':return goals();case'events':return events();case'logs':return logs();case'safety':return safety();case'settings':return settings();default:return overview()}}

async function toggleRuntime(){
  try{
    if(state.runtime&&state.runtime.state==='running'){
      var a=await bridge.stop();
      if(a&&a.status)state.runtime=a.status;
      await refresh();
      return;
    }
    if(state.runtime&&state.runtime.state==='degraded'){
      toast('Repairing the incomplete MCP transport…');
      var stopRes=await bridge.stop();
      if(stopRes&&stopRes.status)state.runtime=stopRes.status;
    }
    var b=await bridge.start();
    if(b&&b.status)state.runtime=b.status;
    if(!b.ok){
      if(/runtime key|API key/i.test(String(b.error||''))){
        var first=(state.config&&state.config.connections||[]).find(function(x){return x.enabled!==false});
        if(first){state.pendingRuntimeStart=true;editConnection(first.id);toast('Enter the runtime API key once, then save to start ForgeLink.',true);return;}
      }
      throw Error(b.error||'Failed to start service');
    }
    state.runtime=b.status;
    await refresh();
  }catch(e){
    await refresh({background:true}).catch(function(){});
    toast(e.message,true);
  }
}
async function choose(){try{var roots=await bridge.chooseFolders();if(!roots.length)return;var all=[].concat(state.roots||[],roots);all=[...new Set(all)];var r=await bridge.saveSharedConfiguration({roots:all,terminalMode:state.terminalMode,systemControlMode:state.systemControlMode,launchAtLogin:state.config&&state.config.launchAtLogin===true});if(!r.ok)throw Error(r.error);await refresh();toast('Workspace folders saved.')}catch(e){toast(e.message,true)}}
async function removeRoot(path){try{await api('/roots',{method:'DELETE',body:JSON.stringify({path:path})});await refresh();toast('Workspace removed.')}catch(e){toast(e.message,true)}}
async function terminalMode(mode){try{await api('/terminal/settings',{method:'POST',body:JSON.stringify({mode:mode})});state.terminalMode=mode;render();toast('Terminal policy: '+mode)}catch(e){toast(e.message,true)}}
async function systemMode(mode){if(mode==='full'&&!window.confirm('Full System Control enables supported host-native actions through dedicated ForgeLink tools. Operating-system privacy controls remain enforced, and command execution still requires the separate Terminal policy. Enable Full System Control?'))return;try{await api('/system/settings',{method:'POST',body:JSON.stringify({mode:mode})});state.systemControlMode=mode;render();toast('System Control: '+mode)}catch(e){toast(e.message,true)}}
async function toggleLocalSecurityMaintenance(){try{if(!(state.maintenance&&state.maintenance.enabled===true)){toast('Protected-source maintenance must be approved from the ForgeLink card in ChatGPT.',true);return}var r=await bridge.setLocalSecurityMaintenance(false);if(r.cancelled)return;if(!r.ok)throw Error(r.error||'Maintenance transition failed');state.maintenance=r.maintenance||state.maintenance;state.runtime=r.status||state.runtime;await refresh();toast('Protected-source maintenance disabled.')}catch(e){toast(e.message,true)}}
async function runCmd(){var i=document.querySelector('#cmd'),o=document.querySelector('#out'),command=i&&i.value.trim();if(!command)return;i.value='';o.innerHTML+='<div class="prompt"><span>forge&gt;</span> '+esc(command)+'</div>';try{var r=await api('/terminal/run',{method:'POST',body:JSON.stringify({command:command,timeoutSeconds:30})});o.innerHTML+='<pre>'+esc(r.stdout||r.output||JSON.stringify(r,null,2))+'</pre>'+(r.stderr?'<pre class="err">'+esc(r.stderr)+'</pre>':'')}catch(e){o.innerHTML+='<pre class="err">'+esc(e.message)+'</pre>'}o.scrollTop=o.scrollHeight}

async function toggleUniversalClient(clientId){
  if(state.universalClientWorking)return;
  var client=(state.universalClients||{})[clientId]||{};
  if(client.conflict){toast(client.error||'A different connector already uses this name. Rename it first.',true);return}
  var enabled=client.configured!==true;
  var runtime=state.universalConnector||{};
  var endpoint=state.connectorEndpointUserEdited?(state.connectorEndpoint||LOCAL_MCP_ENDPOINT):(runtime.endpoint||state.connectorEndpoint||LOCAL_MCP_ENDPOINT);
  state.universalClientWorking=clientId;
  renderContent();
  try{
    var result=await bridge.setUniversalConnectorClient({clientId:clientId,endpoint:endpoint,enabled:enabled});
    if(!result||!result.ok)throw Error(result&&result.error||'Could not update this client configuration.');
    var clients=await bridge.universalConnectorClientsStatus();
    state.universalClients={};(clients||[]).forEach(function(item){state.universalClients[item.id]=item});
    toast(enabled?(client.name||clientId)+' configured in ForgeLink. Authenticate in the client if prompted.':(client.name||clientId)+' disconnected from ForgeLink.');
  }catch(error){toast(error.message||'Could not update this client configuration.',true)}
  finally{state.universalClientWorking=null;renderContent()}
}

async function toggleUniversalConnector(){
  if(state.universalConnectorWorking)return;
  var wasRunning=state.universalConnector&&state.universalConnector.running===true;
  state.universalConnectorWorking=true;
  state.universalConnector=Object.assign({},state.universalConnector||{},{running:false,starting:!wasRunning});
  renderContent();
  try{
    var result=wasRunning?await bridge.universalConnectorStop():await bridge.universalConnectorStart();
    if(!result||!result.ok)throw Error(result&&result.error||'Universal endpoint action failed.');
    state.universalConnector=result.status||await bridge.universalConnectorStatus();
    state.universalConnectorCredential=null;
    if(!wasRunning&&state.universalConnector.endpoint){state.connectorEndpoint=state.universalConnector.endpoint;state.connectorEndpointUserEdited=false}
    if(wasRunning)toast('Universal public endpoint stopped.');
    else toast('Universal HTTPS endpoint is ready.');
  }catch(error){
    await refreshUniversalConnectorStatus();
    toast(error.message||'Could not update the universal endpoint.',true);
  }finally{
    state.universalConnectorWorking=false;
    await refreshUniversalConnectorStatus();
    renderContent();
  }
}
async function refreshUniversalConnectorStatus(){
  if(typeof bridge.universalConnectorStatus!=='function')return null;
  try{
    state.universalConnector=await bridge.universalConnectorStatus();
    if(!state.connectorEndpointUserEdited&&state.universalConnector.endpoint)state.connectorEndpoint=state.universalConnector.endpoint;
    return state.universalConnector;
  }catch(_){return null}
}
async function toggleUniversalConnectorAutoStart(){
  try{
    var next=!(state.universalConnector&&state.universalConnector.autoStart!==false);
    var result=await bridge.setUniversalConnectorAutoStart(next);
    if(!result||!result.ok)throw Error(result&&result.error||'Could not save connector auto-start preference.');
    state.universalConnector=result.status||await bridge.universalConnectorStatus();
    renderContent();
    toast(next?'Secure endpoint will start with ForgeLink.':'Automatic public endpoint startup disabled.');
  }catch(error){toast(error.message||'Could not save auto-start preference.',true)}
}
async function revealUniversalConnectorCredential(){
  try{
    var result=await bridge.universalConnectorCredentials();
    if(!result||!result.ok)throw Error(result&&result.error||'OAuth password is unavailable.');
    state.universalConnectorCredential=result.password;
    renderContent();
    toast('OAuth password revealed for this session.');
  }catch(error){toast(error.message||'Could not reveal OAuth password.',true)}
}

async function removeConnection(id){var c=(state.config&&state.config.connections||[]).find(function(x){return x.id===id});if(!c)return;if(!window.confirm('Remove the '+c.name+' tunnel profile from this computer?'))return;try{var r=await bridge.deleteConnection(id);if(!r.ok)throw Error(r.error);if(state.connectionEditor&&state.connectionEditor.id===id)state.connectionEditor=null;await refresh();toast('Tunnel profile removed.')}catch(e){toast(e.message,true)}}
async function toggleConnection(id,enabled){try{var r=await bridge.setConnectionEnabled(id,enabled);if(!r.ok)throw Error(r.error);await refresh();toast(enabled?'Tunnel enabled.':'Tunnel disabled.')}catch(e){toast(e.message,true)}}
async function revokePermission(kind,pathValue,grantId,label){try{
 if(kind==='maintenance'){if(!window.confirm('Revoke the active protected-source maintenance window now?'))return;await toggleLocalSecurityMaintenance();return;}
 var message=kind==='folder'?'Revoke ChatGPT access to '+label+'? Files will not be deleted.':kind==='terminal'?'Revoke all Terminal access from ChatGPT? Active terminal sessions and jobs will be closed or cancelled.':'Revoke Windows Control from ChatGPT immediately?';
 if(!window.confirm(message))return;
 var payload={kind:kind};if(pathValue)payload.path=pathValue;if(grantId)payload.grantId=grantId;
 var r=await api('/permissions/revoke',{method:'POST',body:JSON.stringify(payload)});state.permissions=r.permissions||state.permissions;
 await refresh();toast(label+' revoked.');
}catch(e){toast(e.message,true)}}

function bind(){
  bindBrowserStudio(state,{bridge,toast,refresh,renderContent});
 document.querySelectorAll('[data-nav]').forEach(function(b){b.onclick=function(){var content=document.querySelector('.content');if(content)content.scrollTop=0;state.page=b.dataset.nav;state.selectedTool=null;if(state.page==='goals'&&!state.goalRoomsLastSuccessAt)state.goalRoomsLoading=true;render();if(state.page==='workspace')loadBrowser(state.browserPath||state.roots[0]);if(state.page==='settings'||state.page==='connectors')refresh();if(state.page==='goals')refreshGoalRoomsPage()}});
 var refreshButton=document.querySelector('#refresh');if(refreshButton)refreshButton.onclick=function(){refresh()};
 var retryButton=document.querySelector('#retryApi');if(retryButton)retryButton.onclick=function(){refresh()};
 var retryGoalRooms=document.querySelector('#retryGoalRooms');if(retryGoalRooms)retryGoalRooms.onclick=refreshGoalRoomsPage;
 var powerButton=document.querySelector('#power');if(powerButton)powerButton.onclick=toggleRuntime;
 document.querySelectorAll('[data-window-action]').forEach(function(b){b.onclick=function(){bridge.windowAction(b.dataset.windowAction)}});
 var chooseButton=document.querySelector('#choose');if(chooseButton)chooseButton.onclick=choose;
 var chooseWorkspaceButton=document.querySelector('#chooseWorkspace');if(chooseWorkspaceButton)chooseWorkspaceButton.onclick=choose;
 document.querySelectorAll('[data-root]').forEach(function(b){b.onclick=function(){removeRoot(decodeURIComponent(b.dataset.root))}});
 document.querySelectorAll('[data-term]').forEach(function(b){b.onclick=function(){terminalMode(b.dataset.term)}});
 document.querySelectorAll('[data-system-mode]').forEach(function(b){b.onclick=function(){systemMode(b.dataset.systemMode)}});
 var runButton=document.querySelector('#run');if(runButton)runButton.onclick=runCmd;
 var commandInput=document.querySelector('#cmd');if(commandInput)commandInput.onkeydown=function(e){if(e.key==='Enter')runCmd()};
 var searchInput=document.querySelector('#search');if(searchInput)searchInput.oninput=function(e){state.search=e.target.value;var pos=e.target.selectionStart;renderContent();requestAnimationFrame(function(){var n=document.querySelector('#search');if(n){n.focus();try{n.setSelectionRange(pos,pos)}catch(_){}}})};
 var refreshTools=document.querySelector('#refreshTools');if(refreshTools)refreshTools.onclick=function(){refresh()};
 document.querySelectorAll('[data-tool]').forEach(function(b){b.onclick=function(){state.selectedTool=state.tools.find(function(t){return t.name===b.dataset.tool})||null;renderContent()}});
 var closeTool=document.querySelector('#closeTool');if(closeTool)closeTool.onclick=function(){state.selectedTool=null;renderContent()};
 var browse=document.querySelector('#browse');if(browse)browse.onclick=function(){loadBrowser(state.browserPath||state.roots[0])};
 var rootHome=document.querySelector('#rootHome');if(rootHome)rootHome.onclick=function(){loadBrowser(state.roots[0])};
 document.querySelectorAll('[data-file-path]').forEach(function(b){b.onclick=function(){b.dataset.fileType==='directory'?loadBrowser(b.dataset.filePath):previewFile(b.dataset.filePath)}});
 var clear=document.querySelector('#clear');if(clear)clear.onclick=function(){state.events=[];renderContent()};
 var reloadLogs=document.querySelector('#reloadLogs');if(reloadLogs)reloadLogs.onclick=async function(){try{state.logs=(await api('/logs?source=server')).lines||[];renderContent()}catch(e){toast(e.message,true)}};
 var addConnection=document.querySelector('#add-connection');if(addConnection)addConnection.onclick=newConnection;
 var saveConnection=document.querySelector('#save-connection');if(saveConnection)saveConnection.onclick=saveConnectionProfile;
 var cancel=document.querySelector('#cancel-connection');if(cancel)cancel.onclick=cancelConnection;
 document.querySelectorAll('[data-edit-connection]').forEach(function(b){b.onclick=function(){editConnection(b.dataset.editConnection)}});
 document.querySelectorAll('[data-delete-connection]').forEach(function(b){b.onclick=function(){removeConnection(b.dataset.deleteConnection)}});
 document.querySelectorAll('[data-connection-toggle]').forEach(function(b){b.onclick=function(){toggleConnection(b.dataset.connectionToggle,!b.classList.contains('on'))}});
 document.querySelectorAll('[data-revoke-permission]').forEach(function(b){b.onclick=function(){revokePermission(b.dataset.permissionKind,b.dataset.permissionPath?decodeURIComponent(b.dataset.permissionPath):null,b.dataset.permissionGrant?decodeURIComponent(b.dataset.permissionGrant):null,b.dataset.permissionLabel?decodeURIComponent(b.dataset.permissionLabel):'Permission')}});
 var refreshPermissions=document.querySelector('#refreshPermissions');if(refreshPermissions)refreshPermissions.onclick=function(){refresh()};
 var runtimeToggle=document.querySelector('[data-toggle="runtime"]');if(runtimeToggle)runtimeToggle.onclick=toggleRuntime;
 var loginToggle=document.querySelector('[data-toggle="login"]');if(loginToggle)loginToggle.onclick=async function(){try{var r=await bridge.setLaunchAtLogin(!(state.config&&state.config.launchAtLogin===true));if(!r.ok)throw Error(r.error);await refresh()}catch(e){toast(e.message,true)}};
 var loginButton=document.querySelector('#loginToggle');if(loginButton)loginButton.onclick=async function(){try{var r=await bridge.setLaunchAtLogin(!(state.config&&state.config.launchAtLogin===true));if(!r.ok)throw Error(r.error);await refresh()}catch(e){toast(e.message,true)}};
 var universalToggle=document.querySelector('#universal-connector-toggle');if(universalToggle)universalToggle.onclick=toggleUniversalConnector;
  document.querySelectorAll('[data-manage-connector]').forEach(function(button){button.onclick=function(){toggleUniversalClient(button.dataset.manageConnector)}});
  document.querySelectorAll('[data-revoke-account]').forEach(function(button){button.onclick=async function(){
    var acct=(state.connectedAccounts||[]).find(function(a){return a.id===button.dataset.revokeAccount});
    if(!acct)return;
    var msg=acct.source==='local-config'?'Disconnect '+acct.accountLabel+' from ForgeLink?':'Revoke active OAuth tokens for '+acct.providerName+' ('+acct.accountLabel+')?';
    if(!window.confirm(msg))return;
    try{
      if(typeof bridge.revokeConnectedAccount!=='function')throw Error('Account revocation requires the ForgeLink desktop app.');
      var r=await bridge.revokeConnectedAccount({clientId:acct.clientId,localClientId:acct.localClientId,dashboardPort:acct.dashboardPort});
      if(!r||!r.ok)throw Error(r&&r.error||'Could not update account access.');
      await refresh();
      toast((acct.providerName||'Account')+' access updated.');
    }catch(e){toast(e.message||'Could not update account access.',true)}
  }});
  var universalAutoStart=document.querySelector('#universal-connector-autostart');if(universalAutoStart)universalAutoStart.onclick=toggleUniversalConnectorAutoStart;
   
   
   
   
   
  var revealUniversalCredential=document.querySelector('#universal-connector-reveal');if(revealUniversalCredential)revealUniversalCredential.onclick=revealUniversalConnectorCredential;
  var hideUniversalCredential=document.querySelector('#hide-universal-credential');if(hideUniversalCredential)hideUniversalCredential.onclick=function(){state.universalConnectorCredential=null;renderContent()};
  var tripSafety=document.querySelector('#tripSafety');if(tripSafety)tripSafety.onclick=async function(){try{var r=await bridge.tripSafety();if(!r.ok)throw Error(r.error||'Safety stop failed');await refresh();toast('Remote mutations are now safety-tripped.')}catch(e){toast(e.message,true)}};
 var resetSafety=document.querySelector('#resetSafety');if(resetSafety)resetSafety.onclick=async function(){try{var r=await bridge.resetSafety();if(r.cancelled)return;if(!r.ok)throw Error(r.error||'Safety reset failed');await refresh();toast('Safety trip reset. UI automation remains disabled.')}catch(e){toast(e.message,true)}};
  var maintenanceButton=document.querySelector('#toggleMaintenance');if(maintenanceButton)maintenanceButton.onclick=toggleLocalSecurityMaintenance;
  var maintenanceBannerButton=document.querySelector('#toggleMaintenanceBanner');if(maintenanceBannerButton)maintenanceBannerButton.onclick=toggleLocalSecurityMaintenance;
   var refreshSafety=document.querySelector('#refreshSafety');if(refreshSafety)refreshSafety.onclick=function(){refresh()};
  var headlessAutomationToggle=document.querySelector('[data-toggle="headless-automation"]');
  if(headlessAutomationToggle)headlessAutomationToggle.onclick=async function(){
    try{
      var nextMode=state.automationMode==='headless'?'off':'headless';
      var r=await bridge.setAutomationMode(nextMode);
      if(!r.ok)throw Error(r.error||'Failed to set automation mode');
      state.automationMode=r.automationMode||nextMode;
      await refresh();
      toast('Automation mode set to '+nextMode.toUpperCase()+'.');
    }catch(e){toast(e.message,true)}
  };
  var headlessBackgroundToggle=document.querySelector('[data-toggle="headless-background"]');
  if(headlessBackgroundToggle)headlessBackgroundToggle.onclick=async function(){
    try{
      var nextState=!state.headlessBackground;
      var r=await bridge.setHeadlessBackground(nextState);
      if(!r.ok)throw Error(r.error||'Failed to set headless background');
      state.headlessBackground=r.headlessBackground!==undefined?r.headlessBackground:nextState;
      await refresh();
      toast('Headless background '+(nextState?'enabled':'disabled')+'.');
    }catch(e){toast(e.message,true)}
  };
  document.querySelectorAll('[data-automation-mode]').forEach(function(b){
    b.onclick=async function(){
      try{
        var targetMode=b.dataset.automationMode;
        if(targetMode===state.automationMode)return;
        var r=await bridge.setAutomationMode(targetMode);
        if(!r.ok)throw Error(r.error||'Failed to set automation mode');
        state.automationMode=r.automationMode||targetMode;
        await refresh();
        toast('Automation mode set to '+targetMode.toUpperCase()+'.');
      }catch(e){toast(e.message,true)}
    };
  });
}
function render(){
  var content=document.querySelector('.content');
  captureWorkspaceScroll();
  var scrollTop=content?content.scrollTop:0;
  var active=document.activeElement;
  var activeId=active&&active.id;
  var selectionStart=active&&typeof active.selectionStart==='number'?active.selectionStart:null;
  var selectionEnd=active&&typeof active.selectionEnd==='number'?active.selectionEnd:null;
  app.innerHTML=shell();
  bind();
  requestAnimationFrame(function(){
    var next=document.querySelector('.content');
    if(next)next.scrollTop=scrollTop;
    restoreWorkspaceScroll();
    if(activeId){var el=document.getElementById(activeId);if(el){el.focus();if(selectionStart!=null&&typeof el.setSelectionRange==='function'){try{el.setSelectionRange(selectionStart,selectionEnd==null?selectionStart:selectionEnd)}catch(_){}}}}
  });
}

bridge.onStatus(function(s){
  state.runtime=s;
  if(s&&s.maintenance){
    state.maintenance=s.maintenance;
  }
  if(s&&s.automationMode!=null){
    state.automationMode=s.automationMode;
  }
  if(s&&s.headlessBackground!=null){
    state.headlessBackground=!!s.headlessBackground;
  }
  if(s&&s.connections&&state.config){
    state.config.connections=(state.config.connections||[]).map(function(x){return Object.assign({},x,s.connections[x.id]?{runtime:s.connections[x.id]}:{})});
  }
  updateChrome();
  if(!userIsEditing()&&!state.connectionEditor){
    renderContent();
  }
});

(function(){var es;function onEvent(e){try{var item=JSON.parse(e.data);state.events.push(item);state.events=state.events.slice(-300);if(state.page==='events'){var panel=document.querySelector('.events-panel');if(panel){var empty=panel.querySelector('.empty');if(empty)empty.remove();var head=panel.querySelector('.event-head');if(head)head.insertAdjacentHTML('afterend',eventRow(item))}}}catch(_){}}try{es=new EventSource(API+'/events/stream');es.addEventListener('forgelink',onEvent);es.addEventListener('gap',function(){state.apiError='Event history gap detected; telemetry will resync automatically.';updateChrome()});es.onerror=function(){}}catch(_){}})();
(async function(){await refresh();setInterval(function(){if(!document.hidden)refresh({background:true})},1500)})();
setInterval(function(){
  var m=state.maintenance;
  if(!m||m.enabled!==true||!m.expiresAt)return;
  var remainingMs=Math.max(0,Number(m.expiresAt)-Date.now());
  if(remainingMs<=0){
    refresh();
    return;
  }
  var timeStr=formatRemainingTime(m.expiresAt);
  var ttl=Number(m.durationMs)||15*60*1000;
  var pct=Math.min(100,Math.max(0,Math.round((remainingMs/ttl)*100)));
  document.querySelectorAll('[data-maintenance-countdown]').forEach(function(el){el.textContent=timeStr+' remaining'});
  document.querySelectorAll('[data-maintenance-header-countdown]').forEach(function(el){el.textContent=timeStr});
  document.querySelectorAll('.maintenance-banner-meter i').forEach(function(el){el.style.width=pct+'%'});
},1000);
