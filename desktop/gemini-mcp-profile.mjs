// A compact model-facing MCP catalogue for Google's Gemini Connected Apps.
const GOOGLE_HOSTS=new Set(['oauth-redirect.googleusercontent.com','oauth-redirect-test.googleusercontent.com','oauth-redirect-sandbox.googleusercontent.com']);
export const GEMINI_MCP_TOOLS=Object.freeze(['backend_status','permission_status','safety_status','list_allowed_directories','inspect_workspace','get_git_status','list_directory','read_text_file','read_file_lines','search_text','write_file','run_project_task','run_terminal_command','ai_mesh_create','ai_mesh_join','ai_mesh_list','ai_mesh_status','ai_mesh_exchange','ai_mesh_task','ai_mesh_heartbeat','ai_mesh_control']);
const GEMINI_TOOL_SET=new Set(GEMINI_MCP_TOOLS);
export function isGeminiOAuthClient(client){
  if(!client||typeof client!=='object')return false;
  if(!/^(?:google|google gemini|gemini(?: web| apps)?)$/i.test(String(client.client_name||'').trim()))return false;
  if(!Array.isArray(client.redirect_uris))return false;
  return client.redirect_uris.some(uri=>{try{const parsed=new URL(String(uri));return parsed.protocol==='https:'&&GOOGLE_HOSTS.has(parsed.hostname.toLowerCase());}catch{return false;}});
}
export function filterToolsForGeminiClient(tools,client){
  if(!Array.isArray(tools))return [];
  // Tool access is governed by the same ForgeLink local permission and safety
  // policies for every provider. Gemini must receive the full catalogue too.
  return tools;
}
