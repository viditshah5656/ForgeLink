function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
}

function serializeForScript(value) {
  return JSON.stringify(String(value ?? '')).replace(/[<>&\u2028\u2029]/g, (character) => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' })[character]);
}

export function buildVideoShareViewerHtml({ shareId, title, nonce }) {
  const safeTitle = escapeHtml(title || 'ForgeLink private video');
  const serializedId = serializeForScript(shareId);
  const serializedTitle = serializeForScript(title || 'ForgeLink private video');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${safeTitle} · ForgeLink</title>
<style nonce="${nonce}">:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#08101f;color:#eef4ff;font:15px/1.5 Inter,ui-sans-serif,system-ui,sans-serif;display:grid;place-items:center;padding:24px}.shell{width:min(900px,100%);border:1px solid #26365a;border-radius:20px;overflow:hidden;background:#0e1930;box-shadow:0 22px 70px #0008}.head{padding:22px 26px;border-bottom:1px solid #26365a;background:linear-gradient(115deg,#132849,#0e1930)}.eyebrow{margin:0 0 7px;color:#73e7c1;font-size:11px;font-weight:800;letter-spacing:.13em}.head h1{margin:0;font-size:clamp(20px,4vw,30px);line-height:1.2}.body{padding:24px 26px}.notice{margin:0 0 18px;color:#adbbd4}.status{min-height:24px;color:#adbbd4}.status.error{color:#ff9f9f}.player{display:none;width:100%;max-height:70vh;background:#000;border-radius:12px}.foot{margin:18px 0 0;color:#8091af;font-size:12px}</style></head>
<body><main class="shell"><header class="head"><p class="eyebrow">FORGELINK · PRIVATE VIDEO</p><h1>${safeTitle}</h1></header><section class="body"><p class="notice">This link verifies access on the ForgeLink owner’s computer before the video is made available.</p><p class="status" id="status" role="status">Verifying your private link…</p><video id="player" class="player" controls playsinline preload="metadata" aria-label="${safeTitle}"></video><p class="foot">Share links expire or can be revoked. Your browser may keep a short private playback cache on this device.</p></section></main>
<script nonce="${nonce}">(() => { const id=${serializedId}; const title=${serializedTitle}; const status=document.getElementById('status'); const player=document.getElementById('player'); const base=window.location.pathname.replace(/\/$/,''); const token=window.location.hash.slice(1); history.replaceState(null,'',base); if(!token){status.className='status error';status.textContent='This private link is incomplete or has already been cleared.';return;} fetch(base+'/session',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','accept':'application/json'},body:JSON.stringify({token})}).then(async(response)=>{if(!response.ok)throw new Error('not-authorized');const payload=await response.json();if(!payload.ok)throw new Error('not-authorized');player.src=base+'/media';player.style.display='block';status.textContent=title+' is ready to play.';}).catch(()=>{status.className='status error';status.textContent='This private link is invalid, expired, revoked, or the owner’s ForgeLink is offline.';}); })();</script></body></html>`;
}
