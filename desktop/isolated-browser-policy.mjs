import net from 'node:net';
import dns from 'node:dns/promises';

const LOCAL_SUFFIX=/(?:^|\.)(?:localhost|local|internal|intranet|lan|home|test|invalid)$/i;
const PRIVATE4=/^(?:0|10|127|100\.(?:6[4-9]|[7-9]\d|1(?:[01]\d|2[0-7]))|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.(?:0\.(?:0|2)|88\.99|168)|198\.(?:18|19|51\.100)|203\.0\.113|22[4-9]|23\d|24\d|25\d)\./;
const PRIVATE6=/^(?:::|fe[89ab]|fc|fd|ff|2001:db8:)/i;
const ACCOUNT_PATH=/(?:^|\/)(?:settings|auth|account|accounts|payment|payments|billing|checkout|security|admin|oauth|api-keys?)(?:\/|$)/i;
const CONSEQUENTIAL=/\b(?:delete|erase|withdraw|transfer funds|purchase|buy now|pay now|place order|confirm order|remove account|disable security|reset password|authorize payment)\b/i;
export function isPublicAddress(address){
  const v=String(address||'').toLowerCase(); const ip=net.isIP(v);
  if(ip===4)return !PRIVATE4.test(v)&&v!=='255.255.255.255';
  if(ip===6)return !PRIVATE6.test(v)&&!v.includes('::ffff:')&&v!=='::1';
  return false;
}
export function validateAgentUrl(input,{resource=false,ownerLogin=false}={}){
  let u;try{u=new URL(String(input||''));}catch{throw Error('An absolute HTTPS URL is required.');}
  if(u.protocol!=='https:'||u.username||u.password||u.href.length>2048)throw Error('Only bounded public HTTPS URLs without embedded credentials are allowed.');
  const h=u.hostname.toLowerCase().replace(/\.$/,'');
  if(!h.includes('.')||net.isIP(h)||h.includes('..')||LOCAL_SUFFIX.test(h))throw Error('Local, private and IP-literal browser destinations are blocked.');
  if(!resource&&!ownerLogin&&['accounts.google.com','login.microsoftonline.com','appleid.apple.com'].includes(h))throw Error('Identity-provider sign-in must happen manually in the visible owner browser.');
  if(!resource&&!ownerLogin&&ACCOUNT_PATH.test(u.pathname)&&(h==='chatgpt.com'||h.endsWith('.chatgpt.com')||h==='gemini.google.com'||h==='accounts.google.com'))throw Error('Account, payment and authentication pages are restricted to the local owner.');
  return u.href;
}
export async function requirePublicDns(url,lookup=dns.lookup){
  const results=await lookup(new URL(url).hostname,{all:true,verbatim:true});
  if(!Array.isArray(results)||!results.length||results.some(e=>!isPublicAddress(e.address)))throw Error('Destination resolves to a private or unverified network address.');
}
export function requireViewport(width,height){
  const w=Number(width),h=Number(height);
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<640||h<480||w>1920||h>1200)throw Error('Viewport must be 640–1920 × 480–1200.');
  return {width:w,height:h};
}
export function requireCoordinates(x,y,width,height){
  const a=Number(x),b=Number(y);
  if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<0||a>=width||b>=height)throw Error('Ghost cursor must remain inside the isolated browser.');
  return {x:a,y:b};
}
export function requireText(text){
  if(typeof text!=='string'||!text.length||text.length>4000||/[\x00-\x08\x0e-\x1f\x7f]/.test(text))throw Error('Text must contain 1–4000 printable characters.');
  return text;
}
export function requireKey(key){
  const allowed={Enter:13,Escape:27,Tab:9,Backspace:8,ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39};
  if(!Object.hasOwn(allowed,key))throw Error('Only Enter, Escape, Tab, Backspace and arrow keys are supported.');
  return {key,code:key,windowsVirtualKeyCode:allowed[key],nativeVirtualKeyCode:allowed[key]};
}
export function assertClickTarget(target={},url){
  if(/^(?:password|file|hidden|email|tel|number|date|time)$/i.test(target.type||'')||/(?:password|cc-number|cc-csc|one-time-code)/i.test(target.autocomplete||''))throw Error('Sensitive form elements are owner-only.');
  if(CONSEQUENTIAL.test(String(target.text||'').slice(0,300)))throw Error('Consequential actions require manual owner confirmation.');
  if(target.href)validateAgentUrl(new URL(String(target.href),url).href);
}
export function assertEditor(target={}){
  if(target.disabled||target.readOnly||/^(?:password|file|hidden|email|tel|number|date|time)$/i.test(target.type||'')||/(?:password|cc-number|cc-csc|one-time-code)/i.test(target.autocomplete||''))throw Error('Sensitive form inputs cannot be typed into.');
  if(target.tag==='TEXTAREA'||target.contentEditable===true)return true;
  if(target.tag==='INPUT'&&['','text','search','url'].includes(String(target.type||'').toLowerCase()))return true;
  throw Error('Click an ordinary text input before typing.');
}
export function assertAgentEnabled(settings={},safety={}){
  if(settings.browserAgentEnabled!==true)throw Error('BROWSER_DISABLED: Enable AI Browser Studio locally inside ForgeLink.');
  if(settings.automationMode!=='headless')throw Error('HEADLESS_DISABLED: Enable ForgeLink Headless Automation.');
  if(safety.tripped===true)throw Error('SAFETY_TRIPPED: Browser agent is disabled by ForgeLink emergency stop.');
  return true;
}
