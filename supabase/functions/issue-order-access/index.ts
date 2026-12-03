// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeActor, storeAdmin, storeCors, storeJson, orderId } from '../_shared/store-auth.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);
  try {
    const actor = await storeActor(req, true);
    if (!actor || actor.kind === 'customer') return storeJson({ error: 'Acesso negado.' }, 403);
    const admin = storeAdmin();
    if (actor.kind === 'staff') {
      const { data, error } = await admin.from('profiles').select('role').eq('id', actor.userId).single();
      if (error) throw new Error('Authorization unavailable');
      if (!['adm','gerente_geral','gerente'].includes(data.role)) return storeJson({ error: 'Acesso negado.' }, 403);
    }
    const body = await req.json();
    const id = orderId(body?.order_id);
    const reference = body?.verification_reference;
    if (!id || typeof reference !== 'string' || !/^[A-Za-z0-9_./:-]{3,120}$/.test(reference)) return storeJson({ error: 'Pedido ou referência de verificação inválidos.' }, 400);
    // O operador/fluxo autorizado deve verificar a identidade antes de emitir e entregar o link.
    const { data, error } = await admin.rpc('issue_store_order_access', { p_order_id: id, p_verification_reference: reference });
    if (error || !data) return storeJson({ error: 'Não foi possível emitir o acesso. Confira o pedido e o limite de links ativos.' }, 409);
    console.log('[issue-order-access] Authorized guest access issued; proof not logged');
    return storeJson({ success: true, confirmation_path: `/confirmacao-pedido/${id}#access_token=${data.access_token}`, expires_at: data.expires_at });
  } catch {
    console.error('[issue-order-access] Access issuance unavailable');
    return storeJson({ error: 'Emissão de acesso temporariamente indisponível.' }, 503);
  }
});
