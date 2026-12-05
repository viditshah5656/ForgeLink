import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

export function createBrowserAgentClient({dataDir,port=24127,request=http.request}={}){
  if(!dataDir)throw Error('Data directory required.');
  return async (action,input={})=>{
    let c;
    try { c=JSON.parse(await fs.readFile(path.join(dataDir,'agent-browser-control.json'),'utf8')); }
    catch { throw Error('ForgeLink desktop browser engine is offline. Run the updated ForgeLink desktop application.'); }
    if(c.port!==port||!/^[a-f0-9]{64}$/.test(c.token||''))throw Error('Invalid browser-engine bridge credentials.');
    if(!['status','open','navigate','snapshot','inspect','workspace','click_label','compose','read_response','move','click','type','scroll','key','close','close_all'].includes(action))throw Error('Unknown browser action.');
    const body=JSON.stringify({action,input});
    if(Buffer.byteLength(body)>16*1024)throw Error('Browser action exceeds 16 KiB.');
    return new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port,method:'POST',path:'/command',timeout:20000,headers:{'x-forgelink-browser-token':c.token,'content-type':'application/json','content-length':Buffer.byteLength(body)}},res=>{
        const chunks=[];let size=0;
        res.on('data',chunk=>{size+=chunk.length;if(size>10*1024*1024)return req.destroy(Error('Browser response too large.'));chunks.push(chunk);});
        res.on('end',()=>{try{const msg=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!msg.ok||res.statusCode!==200)throw Error(msg.error||'Browser action was rejected.');resolve(msg.result);}catch(e){reject(e);}});
      });
      req.on('timeout',()=>req.destroy(Error('Browser bridge timed out.')));
      req.on('error',reject);
      req.end(body);
    });
  };
}
