export function validateRequest(request) {
  const url = new URL(request.url);
  if (url.protocol !== 'https:' || url.username || url.password || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) || url.hostname.includes(':') || url.hostname.endsWith('.local')) throw new Error('Model requires a public HTTPS URL');
  if (!['openai-compatible','anthropic','gemini'].includes(request.providerKind)) throw new Error('Unsupported model provider');
  return { url: url.href, headers: request.headers || {}, body: request.body || {}, providerKind: request.providerKind };
}
export function decisionRequest(snapshot, messages) {
  const req = validateRequest(snapshot), body = { ...req.body };
  for (const key of ['tools','tool_choice','toolConfig','system','systemInstruction','contents','messages','stream','stream_options','response_format']) delete body[key];
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const turns = messages.filter(m => m.role !== 'system');
  if (req.providerKind === 'anthropic') {
    body.system = system; body.messages = turns.map(m => ({ role: m.role, content: m.content }));
    if (!body.messages.length || body.messages[0].role !== 'user') body.messages.unshift({ role: 'user', content: '请检查现在是否适合主动联系。' });
    if (!body.thinking) body.max_tokens = 1400;
  } else if (req.providerKind === 'gemini') {
    body.systemInstruction = { parts: [{ text: system }] };
    body.contents = turns.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    if (!body.contents.length) body.contents.push({ role: 'user', parts: [{ text: '请检查现在是否适合主动联系。' }] });
  } else {
    body.messages = messages; body.stream = false;
    if (!body.max_tokens && !body.max_completion_tokens) body.max_tokens = 1400;
  }
  return { ...req, body };
}
export function responseText(kind, data) {
  if (kind === 'anthropic') return (data.content || []).filter(p => p.type === 'text').map(p => p.text).join('');
  if (kind === 'gemini') return (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  const content = data.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : (content || []).map(p => p.text || '').join('');
}
