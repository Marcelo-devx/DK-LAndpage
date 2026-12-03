// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson, orderId, sha256 } from '../_shared/store-auth.ts';
import { mercadoPagoAccount, mercadoPagoRequest, reconcileMercadoPagoPayment } from '../_shared/mercadopago.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: storeCors });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);
  try {
    const body = await req.json();
    const id = orderId(body?.order_id);
    if (!id || Object.keys(body).some(key => !['order_id', 'access_token'].includes(key))) return storeJson({ error: 'Pedido inválido.' }, 400);
    const actor = await storeActor(req);
    const admin = storeAdmin();
    const { data: order, error: orderError } = await admin.from('orders').select('id,user_id,total_price,payment_method').eq('id', id).maybeSingle();
    if (orderError) throw new Error('Order query failed');
    let authorized = !!order && !!actor && (actor.kind === 'internal' || actor.userId === order.user_id);
    if (!authorized && order && !order.user_id) {
      const proof = req.headers.get('x-order-access-token') || body.access_token || '';
      if (typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof)) {
        const { data, error } = await admin.from('store_order_access').select('order_id').eq('order_id', id).eq('token_hash', await sha256(proof)).gt('expires_at', new Date().toISOString()).maybeSingle();
        if (error) throw new Error('Access query failed');
        authorized = !!data;
      }
    }
    if (!authorized || !order || !['Cartão de Crédito', 'credit_card'].includes(order.payment_method)) return storeJson({ error: 'Pedido indisponível ou acesso negado.' }, 404);
    const { data: settled, error: settledError } = await admin.from('store_mp_payments').select('payment_id,amount').eq('order_id', id).maybeSingle();
    if (settledError) throw new Error('Settlement query failed');
    if (settled) {
      const payment = await mercadoPagoRequest('/v1/payments/' + settled.payment_id);
      const account = await mercadoPagoAccount();
      if (String(payment?.id) !== settled.payment_id || String(payment.external_reference) !== String(id) ||
          String(payment.collector_id) !== String(account.id) || payment.currency_id !== 'BRL' ||
          payment.payment_type_id !== 'credit_card' || Number(payment.transaction_amount) !== Number(settled.amount)) throw new Error('Payment mismatch');
      return storeJson({ success: true, status: Number(payment.transaction_amount_refunded || 0) > 0 ? 'refunded' : payment.status, order_id: id });
    }
    const { data: attempt, error: attemptError } = await admin.from('store_mp_attempts').select('id,payment_id,amount,state').eq('order_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (attemptError) throw new Error('Attempt query failed');
    if (!attempt) return storeJson({ success: true, status: 'not_started', order_id: id });
    if (!attempt.payment_id) return storeJson({ success: false, code: 'payment_reconciliation_required', error: 'Tentativa sem confirmação. Não faça outro pagamento; solicite a conferência do pedido.' }, 409);
    const payment = await mercadoPagoRequest('/v1/payments/' + attempt.payment_id);
    const account = await mercadoPagoAccount();
    if (String(payment?.id) !== attempt.payment_id || String(payment.external_reference) !== String(id) ||
        String(payment.collector_id) !== String(account.id) || payment.currency_id !== 'BRL' ||
        payment.payment_type_id !== 'credit_card' || Number(payment.transaction_amount) !== Number(attempt.amount) ||
        payment.metadata?.store_payment_attempt_id !== attempt.id) throw new Error('Payment mismatch');
    if (payment.status === 'approved') await reconcileMercadoPagoPayment(payment, attempt.payment_id);
    if (['rejected', 'cancelled'].includes(payment.status)) {
      const { error } = await admin.from('store_mp_attempts').update({ state: 'rejected' }).eq('id', attempt.id).in('state', ['prepared', 'pending']);
      if (error) throw new Error('Attempt persistence failed');
    }
    console.log('[get-mercadopago-payment] Authorized payment status checked');
    return storeJson({ success: true, status: payment.status, order_id: id });
  } catch {
    console.error('[get-mercadopago-payment] Payment status unavailable');
    return storeJson({ success: false, error: 'Não foi possível conferir o pagamento. Não faça outra cobrança antes da conferência.' }, 503);
  }
});
