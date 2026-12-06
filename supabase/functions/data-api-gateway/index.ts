// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { getDataApiGatewayKey } from '../_shared/data-api-gateway-access.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};

const BLOCK_SECONDS = 24 * 60 * 60;
const MAX_REQUEST_BYTES = 5 * 1024 * 1024;
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const requestHeaderNames = [
  'accept', 'content-type', 'prefer', 'range', 'range-unit', 'accept-profile', 'content-profile', 'x-client-info',
];
const responseHeaderNames = [
  'content-type', 'content-range', 'range-unit', 'location', 'preference-applied', 'retry-after', 'www-authenticate',
];

function envelope(status: number, body: string | null, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ status, body, headers }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
function failure(status: number, code: string, message: string, retryAfter?: number): Response {
  return envelope(status, JSON.stringify({ code, message, details: null, hint: null }), {
    'content-type': 'application/json',
    ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}),
  });
}
async function readPayload(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new Error('Invalid payload');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new Error('Payload too large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally {
    reader.releaseLock();
  }
}
async function sha256(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash)).map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function redis(command: (string | number)[]): Promise<unknown> {
  const url = Deno.env.get('UPSTASH_REDIS_REST_URL');
  const token = Deno.env.get('UPSTASH_REDIS_REST_TOKEN');
  if (!url || !token) throw new Error('Redis configuration unavailable');
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.upstash.io')) {
    throw new Error('Redis configuration invalid');
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Redis unavailable');
  const data = await response.json();
  if (!data || data.error || !Object.prototype.hasOwnProperty.call(data, 'result')) {
    throw new Error('Redis unavailable');
  }
  return data.result;
}
async function remainingBlock(key: string): Promise<number> {
  const remaining = await redis(['TTL', key]);
  if (typeof remaining !== 'number' || remaining === -1 || remaining < -2) {
    throw new Error('Invalid block state');
  }
  return Math.max(0, remaining);
}
async function blockUser(key: string): Promise<number> {
  const created = await redis(['SET', key, 'unauthorized', 'EX', BLOCK_SECONDS, 'NX']);
  if (created !== 'OK' && created !== null) throw new Error('Block could not be persisted');
  if (created === 'OK') {
    console.warn('[data-api-gateway] Verified session blocked for 24 hours');
    return BLOCK_SECONDS;
  }
  return await remainingBlock(key);
}
function changesProfileRole(method: string, body: string | null): boolean {
  if (!body || !['POST', 'PATCH', 'PUT'].includes(method)) return false;
  let value: unknown;
  try { value = JSON.parse(body); } catch { return false; }
  const records = Array.isArray(value) ? value : [value];
  return records.some(record => {
    if (!record || typeof record !== 'object' || !Object.prototype.hasOwnProperty.call(record, 'role')) return false;
    return method !== 'POST' || (record as Record<string, unknown>).role !== 'user';
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') return failure(405, 'GATEWAY_METHOD', 'Método não permitido.');
  let payload: unknown;
  try {
    payload = await readPayload(req);
  } catch {
    return failure(400, 'GATEWAY_PAYLOAD', 'Requisição inválida ou acima do limite de 5 MB.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return failure(400, 'GATEWAY_PAYLOAD', 'Requisição inválida.');
  }
  const { path, method, body, headers: incomingHeaders } = payload as Record<string, unknown>;
  if (typeof path !== 'string' || path.length > 32768 ||
      !/^\/(?:rpc\/)?[A-Za-z_][A-Za-z0-9_]*(?:\?[^#]*)?$/.test(path) ||
      typeof method !== 'string' || !['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ||
      (body !== null && typeof body !== 'string') ||
      !incomingHeaders || typeof incomingHeaders !== 'object' || Array.isArray(incomingHeaders) ||
      (['GET', 'HEAD'].includes(method) && body !== null)) {
    return failure(400, 'GATEWAY_PAYLOAD', 'Requisição inválida.');
  }
  const originalHeaders = new Headers();
  try {
    for (const [name, value] of Object.entries(incomingHeaders)) {
      if (typeof value !== 'string' || value.length > 8192) throw new Error('Invalid header');
      if (requestHeaderNames.includes(name.toLowerCase())) originalHeaders.set(name, value);
    }
  } catch {
    return failure(400, 'GATEWAY_HEADERS', 'Cabeçalhos inválidos.');
  }
  for (const name of ['accept-profile', 'content-profile']) {
    if (originalHeaders.has(name) && originalHeaders.get(name) !== 'public') {
      return failure(400, 'GATEWAY_SCHEMA', 'Schema não permitido.');
    }
  }
  const projectUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!projectUrl || !anonKey || !serviceKey) return failure(503, 'GATEWAY_UNAVAILABLE', 'Serviço temporariamente indisponível.');
  const token = req.headers.get('authorization')?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  if (!token || token === serviceKey) return failure(401, 'GATEWAY_SESSION', 'Credencial inválida.');
  const target = new URL(`${projectUrl.replace(/\/$/, '')}/rest/v1${path}`);
  let blockKey: string | null = null;
  try {
    if (token !== anonKey) {
      const auth = createClient(projectUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await auth.auth.getClaims(token);
      if (error || !data?.claims || data.claims.role !== 'authenticated' ||
          typeof data.claims.sub !== 'string' || !/^[a-f0-9-]{36}$/i.test(data.claims.sub)) {
        return failure(401, 'GATEWAY_SESSION', 'Sessão inválida ou expirada.');
      }
      blockKey = `data-api:blocked:user:${await sha256(data.claims.sub)}`;
      const remaining = await remainingBlock(blockKey);
      if (remaining > 0) return failure(429, 'GATEWAY_BLOCKED', 'Acesso à Data API bloqueado temporariamente após uma tentativa não autorizada.', remaining);
    }
    // Não usa x-forwarded-for ou outro header do cliente para bloquear terceiros.
    if (target.pathname === '/rest/v1/profiles' && changesProfileRole(method, body as string | null)) {
      if (blockKey) {
        const remaining = await blockUser(blockKey);
        return failure(429, 'GATEWAY_BLOCKED', 'Cargos só podem ser alterados pelo acesso administrativo direto ao banco.', remaining || BLOCK_SECONDS);
      }
      return failure(403, '42501', 'Cargos não podem ser alterados pela API.');
    }
    originalHeaders.set('apikey', anonKey);
    originalHeaders.set('authorization', `Bearer ${token}`);
    originalHeaders.set('x-data-api-gateway-key', await getDataApiGatewayKey());
    const response = await fetch(target, {
      method,
      headers: originalHeaders,
      body: body as string | null,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    const responseBody = method === 'HEAD' || [204, 205, 304].includes(response.status) ? null : await response.text();
    if (blockKey && [401, 403].includes(response.status) && responseBody) {
      let roleChangeDenied = false;
      try {
        const denied = JSON.parse(responseBody);
        roleChangeDenied = denied.code === '42501' && typeof denied.message === 'string' &&
          /^Cargos só podem ser (?:definidos|alterados) pelo acesso administrativo direto ao banco\./.test(denied.message);
      } catch { /* Não altera respostas não JSON. */ }
      if (roleChangeDenied) {
        const remaining = await blockUser(blockKey);
        return failure(429, 'GATEWAY_BLOCKED', 'Acesso à Data API bloqueado por uma tentativa de alteração de cargo.', remaining || BLOCK_SECONDS);
      }
    }
    const returnedHeaders: Record<string, string> = {};
    for (const name of responseHeaderNames) {
      const value = response.headers.get(name);
      if (value !== null) returnedHeaders[name] = value;
    }
    return envelope(response.status, responseBody, returnedHeaders);
  } catch {
    console.error('[data-api-gateway] Dependency unavailable; request not retried or bypassed');
    return failure(503, 'GATEWAY_UNAVAILABLE', 'Não foi possível concluir a requisição agora. Nenhum acesso direto alternativo foi utilizado.');
  }
});
