// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson, orderId } from '../_shared/store-auth.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (!['GET','POST'].includes(req.method)) return storeJson({ error: 'Method not allowed' }, 405);
  try {
    const actor = await storeActor(req, true);
    if (!actor || actor.kind === 'customer') return storeJson({ error: 'Acesso negado.' }, 403);
    const url = new URL(req.url);
    const body = req.method === 'POST' ? await req.json() : {};
    const id = orderId(req.method === 'GET' ? url.searchParams.get('id') || url.searchParams.get('order_id') : body.id ?? body.order_id);
    if (!id) return storeJson({ error: 'Pedido inválido.' }, 400);
    const admin = storeAdmin();
    const { data: order, error } = await admin.from('orders').select('id,user_id,created_at,total_price,shipping_cost,donation_amount,coupon_discount,status,payment_method,shipping_address,delivery_status,delivery_info,recipient_note,guest_email,guest_phone,guest_cpf_cnpj,benefits_used').eq('id',id).maybeSingle();
    if (error) throw new Error('Order query failed');
    if (!order) return storeJson({ error: 'Pedido não encontrado.' },404);
    const { data: items, error: itemsError } = await admin.from('order_items').select('id,order_id,item_id,item_type,variant_id,name_at_purchase,quantity,price_at_purchase,image_url_at_purchase').eq('order_id',id);
    if (itemsError) throw new Error('Items query failed');
    let profile = null;
    if (order.user_id) {
      const result = await admin.from('profiles').select('first_name,last_name,phone,cpf_cnpj').eq('id',order.user_id).maybeSingle();
      if (result.error) throw new Error('Profile query failed');
      profile = result.data;
    }
    console.log('[get-order-details] Authorized integration/staff query completed');
    return storeJson({ ...order, profiles: profile ? [profile] : [], order_items: items || [] });
  } catch {
    console.error('[get-order-details] Query unavailable');
    return storeJson({ error: 'Consulta temporariamente indisponível.' },503);
  }
});
