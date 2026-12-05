/**
 * Provider-neutral MCP tools for strictly isolated browser sessions.
 * Never dispatches native Windows mouse/keyboard input.
 */
export function registerIsolatedBrowserTools(server,{z,common,command}){
 const ro={readOnlyHint:true,destructiveHint:false,openWorldHint:false};
 const rw={readOnlyHint:false,destructiveHint:false,openWorldHint:false};
 const sessionId=z.string().uuid();
 const note='Only an owner-enabled, private Electron/Chromium browser may be controlled. The physical cursor, keyboard, clipboard, OS windows and system settings are not accessible.';
 const textCall=(action)=>(async input=>({content:[{type:'text',text:JSON.stringify(await command(action,input),null,2)}]}));
 const register=(name,description,inputSchema,annotations,handler)=>{
   server.registerTool(name,{description:description+' '+note,inputSchema,annotations,...common},handler||textCall(name.replace('browser_agent_','')));
 };
 register('browser_agent_status','List private browser sessions and the current opt-in status.',{},ro);
 register('browser_agent_open','Launch a private AI browser with a glowing virtual cursor. ChatGPT and Gemini sessions have separate providers; owner login is done locally.',{
  provider:z.enum(['chatgpt','gemini','browser']).optional().default('browser'),
  url:z.string().url().max(2048).optional(),
  width:z.number().int().min(640).max(1920).optional().default(1280),
  height:z.number().int().min(480).max(1200).optional().default(800),
  reuseExisting:z.boolean().optional().default(true)
 },rw);
 register('browser_agent_navigate','Navigate one private browser to a public HTTPS page; private-network destinations are blocked.',{sessionId,url:z.string().url().max(2048)},rw);
 register('browser_agent_inspect','Discover up to 80 visible, nonsensitive interactive elements with labels and coordinates without reading user-entered field values.',{sessionId,limit:z.number().int().min(1).max(80).optional().default(48)},ro);
 register('browser_agent_workspace','Check whether a ChatGPT or Gemini editor is ready and whether owner sign-in controls are visible, without reading drafted text.',{sessionId},ro);
 register('browser_agent_click_label','Click one uniquely named visible safe browser control; ambiguous labels require explicit occurrence.',{
  sessionId,label:z.string().min(1).max(120),exact:z.boolean().optional().default(true),occurrence:z.number().int().min(0).max(79).optional()
 },rw);
 register('browser_agent_compose','Find the verified ChatGPT/Gemini prompt editor and type a new draft. Defaults to NO SUBMISSION. submit=true is only for an explicit user request to send; never auto-send private data.',{
  sessionId,text:z.string().min(1).max(4000),submit:z.boolean().optional().default(false)
 },rw);
 register('browser_agent_read_response','Read only the most recent rendered assistant response on the current isolated ChatGPT or Gemini page. Does not read input fields, hidden prompts, or account pages.',{
  sessionId,limit:z.number().int().min(1).max(3).optional().default(1)
 },ro);
 register('browser_agent_observe','Capture a real isolated-browser PNG screenshot and safe interactive-element coordinates in one multimodal MCP result.',{
  sessionId,limit:z.number().int().min(1).max(80).optional().default(48)
 },ro,async input=>{
  const [page,shot]=await Promise.all([command('inspect',input),command('snapshot',{sessionId:input.sessionId})]);
  const {data,...meta}=shot;
  return {content:[{type:'image',data,mimeType:shot.mimeType}],structuredContent:{...meta,elements:page.elements,elementCount:page.elements.length}};
 });
 register('browser_agent_snapshot','Take a private browser PNG screenshot showing the luminous AI cursor, for multimodal visual reasoning.',{sessionId},ro,
 async input=>{
  const result=await command('snapshot',input);
  const {data,...meta}=result;
  return {content:[{type:'image',data,mimeType:'image/png'}],structuredContent:meta};
 });
 register('browser_agent_move','Move the synthetic glowing AI cursor in private browser coordinates; physical Windows cursor is unaffected.',{
  sessionId,x:z.number().int().min(0).max(1919),y:z.number().int().min(0).max(1199)
 },rw);
 register('browser_agent_click','Click inside the private browser at viewport coordinates. Sensitive and consequential controls are blocked.',{
  sessionId,x:z.number().int().min(0).max(1919).optional(),y:z.number().int().min(0).max(1199).optional(),
  button:z.enum(['left','right']).optional().default('left')
 },rw);
 register('browser_agent_type','Type printable text into the focused ordinary field of the private browser. Credentials and security fields are blocked.',{
  sessionId,text:z.string().min(1).max(4000)
 },rw);
 register('browser_agent_scroll','Scroll within the private browser without scrolling or focusing your real desktop.',{
  sessionId,x:z.number().int().min(0).max(1919).optional(),y:z.number().int().min(0).max(1199).optional(),
  deltaY:z.number().int().min(-1500).max(1500)
 },rw);
 register('browser_agent_key','Send only allowlisted navigation keys to the isolated Chromium page.',{
  sessionId,key:z.enum(['Enter','Escape','Tab','Backspace','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'])
 },rw);
 register('browser_agent_close','Close one private browser and destroy its session.',{sessionId},rw);
 register('browser_agent_close_all','Immediately destroy every isolated browser; an owner can also do this in Browser Studio.',{},rw);
}
