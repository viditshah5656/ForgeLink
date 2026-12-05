import test from 'node:test';
import assert from 'node:assert/strict';
import { instructionsForMcpClient, PROVIDER_NEUTRAL_MCP_INSTRUCTIONS } from './provider-instructions.mjs';

const chatGptInstructions = 'FORGELINK CHATGPT PERMISSIONS and MCP Apps instructions';

test('ChatGPT retains its existing host-specific instructions', () => {
  for (const clientInfo of [
    { name: 'ChatGPT' },
    { name: 'ChatGPT Web' },
    { name: 'com.openai.chatgpt' },
  ]) {
    assert.equal(instructionsForMcpClient(clientInfo, chatGptInstructions), chatGptInstructions);
  }
});

test('Gemini receives provider-neutral policy plus its own connection hint', () => {
  const instructions = instructionsForMcpClient({ name: 'Gemini Web' }, chatGptInstructions);
  assert.match(instructions, /FORGELINK PROVIDER-NEUTRAL MCP GUIDE/);
  assert.match(instructions, /approved roots and the current local permission modes/i);
  assert.match(instructions, /Never bypass an access denial/i);
  assert.match(instructions, /Connected Apps.*Custom apps/i);
  assert.match(instructions, /@ and select the ForgeLink connected app/i);
  assert.doesNotMatch(instructions, /FORGELINK CHATGPT PERMISSIONS/);
});

test('unknown MCP clients receive portable tool, safety, and fallback guidance', () => {
  const instructions = instructionsForMcpClient({ name: 'AnyMcpHost' }, chatGptInstructions);
  assert.equal(instructions, PROVIDER_NEUTRAL_MCP_INSTRUCTIONS);
  assert.match(instructions, /one shared MCP tool registry/i);
  assert.match(instructions, /MCP Apps and rich artifact viewers are host capabilities/i);
  assert.match(instructions, /provider is connected merely because a profile was generated/i);
  assert.doesNotMatch(instructions, /FORGELINK CHATGPT PERMISSIONS/);
});

test('missing client metadata safely defaults to provider-neutral instructions', () => {
  assert.equal(instructionsForMcpClient(null, chatGptInstructions), PROVIDER_NEUTRAL_MCP_INSTRUCTIONS);
});
