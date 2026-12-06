// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

declare const Deno: { env: { get(name: string): string | undefined } };
let cachedKey: { value: string; expiresAt: number } | null = null;
let pendingKey: Promise<string> | null = null;

export async function getDataApiGatewayKey(): Promise<string> {
  if (cachedKey && cachedKey.expiresAt > Date.now()) return cachedKey.value;
  if (pendingKey) return pendingKey;
  pendingKey = (async () => {
    const url = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) throw new Error('Gateway configuration unavailable');
    const admin = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc('get_data_api_gateway_key');
    if (error || typeof data !== 'string' || !/^[a-f0-9]{64}$/.test(data)) {
      throw new Error('Gateway configuration unavailable');
    }
    cachedKey = { value: data, expiresAt: Date.now() + 60000 };
    return data;
  })();
  try {
    return await pendingKey;
  } finally {
    pendingKey = null;
  }
}

// Só adiciona a prova em chamadas ao REST deste projeto; nunca em Auth ou serviços externos.
export async function dataApiServerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const projectUrl = Deno.env.get('SUPABASE_URL');
  if (projectUrl && url.origin === new URL(projectUrl).origin && url.pathname.startsWith('/rest/v1/')) {
    request.headers.set('x-data-api-gateway-key', await getDataApiGatewayKey());
  }
  return fetch(request);
}
