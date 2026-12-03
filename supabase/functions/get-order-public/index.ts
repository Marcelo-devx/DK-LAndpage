// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson, orderId, sha256 } from '../_shared/store-auth.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (!['GET', 'POST'].includes(req.method)) return storeJson({ error: 'Method not allowed' }, 405);
  try {
    const url = new URL(req.url);
    const body = req.method === 'POST' ? await req.json() : {};
    const id = orderId(req.method === 'GET' ? url.searchParams.get('order_id') || url.searchParams.get('id') : body.order_id ?? body.id ?? body.orderId);
    if (!id) return storeJson({ success: false, error: 'Pedido inválido.' }, 400);
    const actor = await storeActor(req, true);
    const admin = storeAdmin();
    const { data: order, error } = await admin.from('orders')
      .select('id,user_id,created_at,total_price,shipping_cost,donation_amount,coupon_discount,status,payment_method,shipping_address')
      .eq('id', id).maybeSingle();
    if (error) throw new Error('Order query failed');
    let allowed = !!order && !!actor && (actor.kind !== 'customer' || order.user_id === actor.userId);
    if (!allowed && order && !order.user_id) {
      const proof = req.headers.get('x-order-access-token') || body.access_token || '';
      if (typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof)) {
        const { data: access, error: accessError } = await admin.from('store_order_access').select('order_id')
          .eq('order_id', id).eq('token_hash', await sha256(proof)).gt('expires_at', new Date().toISOString()).maybeSingle();
        if (accessError) throw new Error('Access query failed');
        allowed = !!access;
      }
    }
    if (!allowed || !order) return storeJson({ success: false, error: 'Pedido não encontrado ou acesso não autorizado.' }, 404);
    const { data: items, error: itemsError } = await admin.from('order_items')
      .select('name_at_purchase,quantity,price_at_purchase,image_url_at_purchase').eq('order_id', id);
    if (itemsError) throw new Error('Items query failed');
    const address = order.shipping_address || {};
    const shipping_address = Object.fromEntries(['street','number','neighborhood','city','state','cep','complement','first_name','last_name'].map(key => [key,address[key]]));
    const { user_id: _, ...summary } = order;
    console.log('[get-order-public] Authorized order summary returned');
    return storeJson({ success: true, order: { ...summary, shipping_address }, items: items || [] });
  } catch {
    console.error('[get-order-public] Order summary unavailable');
    return storeJson({ success: false, error: 'Não foi possível consultar o pedido.' }, 503);
  }
});
