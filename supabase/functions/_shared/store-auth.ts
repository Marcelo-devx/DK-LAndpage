// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { dataApiServerFetch } from './data-api-gateway-access.ts';
declare const Deno: { env: { get(name: string): string | undefined } };

export const storeCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret, x-webhook-token, x-order-access-token, x-delivery-token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
export const storeJson = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...storeCors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
export function storeAdmin() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Server configuration missing');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function sameSecret(value: string, secret: string): Promise<boolean> {
  if (!value || !secret) return false;
  const a = await sha256(value), b = await sha256(secret);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
export type StoreActor = { kind: 'internal' | 'integration' | 'staff' | 'customer'; userId?: string; email?: string };
export async function storeActor(req: Request, allowIntegration = false): Promise<StoreActor | null> {
  const bearer = req.headers.get('Authorization')?.match(/^Bearer\s+([^\s]+)$/i)?.[1] || '';
  if (await sameSecret(bearer, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')) return { kind: 'internal' };
  if (allowIntegration) {
    const candidates = [bearer, req.headers.get('apikey') || '', req.headers.get('x-webhook-secret') || '', req.headers.get('x-webhook-token') || ''].filter(Boolean);
    const admin = storeAdmin();
    const { data, error } = await admin.from('app_settings').select('value').eq('key', 'n8n_integration_token').maybeSingle();
    if (error) throw new Error('Integration authorization unavailable');
    const secrets = [Deno.env.get('N8N_SECRET_TOKEN') || '', data?.value?.trim() || ''].filter(Boolean);
    for (const candidate of candidates) for (const secret of secrets) {
      if (await sameSecret(candidate, secret)) return { kind: 'integration' };
    }
  }
  if (!bearer) return null;
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${bearer}` }, fetch: dataApiServerFetch },
  });
  const { data: { user }, error } = await client.auth.getUser(bearer);
  if (error || !user) return null;
  const { data: blocked, error: blockedError } = await client.rpc('is_account_blocked');
  if (blockedError || blocked !== false) return null;
  const { data: profile, error: profileError } = await client.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profileError || !profile) return null;
  return { kind: ['adm', 'gerente_geral', 'gerente', 'logistica'].includes(profile.role) ? 'staff' : 'customer', userId: user.id, email: user.email };
}
export function orderId(value: unknown): number | null {
  const text = String(value ?? '');
  if (!/^[1-9]\d*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}
