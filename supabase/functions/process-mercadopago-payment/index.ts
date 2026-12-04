// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson, orderId, sha256 } from '../_shared/store-auth.ts';
import { mercadoPagoConfiguration, mercadoPagoAccount, mercadoPagoRequest, reconcileMercadoPagoPayment } from '../_shared/mercadopago.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (req.method === 'GET' && new URL(req.url).pathname.endsWith('/health')) return storeJson({ status: 'ok', function: 'process-mercadopago-payment', card_payments_enabled: (await mercadoPagoConfiguration()).enabled });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);
  try {
    if (!(await mercadoPagoConfiguration()).enabled) return storeJson({ success: false, code: 'card_payment_maintenance', error: 'Pagamento com cartão indisponível. Finalize seu pedido com Pix.' }, 503);
    const body = await req.json();
    const allowedFields = ['order_id', 'external_reference', 'token', 'cardToken', 'installments', 'payment_method_id', 'issuer_id', 'payer', 'access_token', 'amount', 'transaction_amount'];
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowedFields.includes(key))) return storeJson({ success: false, error: 'Operação de pagamento inválida.' }, 400);
    const id = orderId(body.order_id ?? body.external_reference);
    if (!id || (body.external_reference !== undefined && String(body.external_reference) !== String(id))) return storeJson({ success: false, error: 'Pedido inválido.' }, 400);
    const actor = await storeActor(req);
    const admin = storeAdmin();
    const { data: order, error: orderError } = await admin.from('orders').select('id,user_id,status,total_price,payment_method,shipping_address,guest_email').eq('id', id).maybeSingle();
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
    if (!authorized || !order) return storeJson({ success: false, error: 'Pedido indisponível ou acesso negado.' }, 404);
    const { data: settled, error: settledError } = await admin.from('store_mp_payments').select('payment_id').eq('order_id', id).maybeSingle();
    if (settledError) throw new Error('Settlement query failed');
    if (settled) return storeJson({ success: true, status: 'already_processed', order_id: id });
    const { data: cardAllowed, error: cardAccessError } = await admin.rpc('is_store_card_payment_allowed', { p_user_id: order.user_id });
    if (cardAccessError) throw new Error('Card authorization query failed');
    if (cardAllowed !== true) return storeJson({ success: false, code: 'card_access_required', error: 'Pagamento com cartão não está liberado para este cliente. Utilize Pix.' }, 403);
    if (!['Aguardando Pagamento','Pendente'].includes(order.status) || !['Cartão de Crédito','credit_card'].includes(order.payment_method)) return storeJson({ success: false, error: 'Pedido indisponível para pagamento com cartão.' }, 409);
    const token = body.token || body.cardToken;
    const installments = Number(body.installments);
    const method = body.payment_method_id;
    const identification = body.payer?.identification;
    if (typeof token !== 'string' || !token || token.length > 512 || typeof method !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(method) ||
        !Number.isInteger(installments) || installments < 1 || installments > 12 ||
        !identification || !['CPF','CNPJ'].includes(identification.type) || typeof identification.number !== 'string' ||
        !(identification.type === 'CPF' ? /^\d{11}$/ : /^\d{14}$/).test(identification.number)) return storeJson({ success: false, error: 'Dados do cartão inválidos.' }, 400);
    let email = order.guest_email || order.shipping_address?.email;
    if (order.user_id) {
      const { data, error } = await admin.auth.admin.getUserById(order.user_id);
      if (error) throw new Error('Payer query failed');
      email = data.user?.email;
    }
    if (!email) return storeJson({ success: false, error: 'Email de cobrança indisponível.' }, 400);
    const amount = Number(order.total_price);
    if (!Number.isFinite(amount) || amount <= 0) return storeJson({ success: false, error: 'Total inválido.' }, 400);
    const account = await mercadoPagoAccount();
    const methods = await mercadoPagoRequest('/v1/payment_methods');
    if (!Array.isArray(methods) || !methods.some(item => item.id === method && item.payment_type_id === 'credit_card' && item.status === 'active')) return storeJson({ success: false, error: 'Apenas cartões de crédito disponíveis são aceitos.' }, 400);
    const payload: any = {
      token, payment_method_id: method, installments, transaction_amount: amount,
      external_reference: String(id), capture: true, statement_descriptor: 'DKCWB',
      notification_url: 'https://jrlozhhvwqfmjtkmvukf.supabase.co/functions/v1/mercadopago-webhook',
      payer: { email, identification: { type: identification.type, number: identification.number } },
    };
    if (body.issuer_id !== undefined && body.issuer_id !== null && body.issuer_id !== '') {
      if (!/^[1-9]\d*$/.test(String(body.issuer_id))) return storeJson({ success: false, error: 'Emissor inválido.' }, 400);
      payload.issuer_id = String(body.issuer_id);
    }
    const fingerprint = await sha256(JSON.stringify(payload));
    const { data: attempt, error: attemptError } = await admin.rpc('begin_store_mp_attempt', { p_order_id: id, p_fingerprint: fingerprint });
    if (attemptError || !attempt) return storeJson({ success: false, code: 'payment_reconciliation_required', error: 'A tentativa anterior precisa ser verificada antes de um novo pagamento.' }, 409);
    payload.metadata = { store_order_id: String(id), store_payment_attempt_id: attempt.id };
    const payment = attempt.payment_id
      ? await mercadoPagoRequest('/v1/payments/' + attempt.payment_id)
      : await mercadoPagoRequest('/v1/payments', { method: 'POST', headers: { 'X-Idempotency-Key': attempt.id }, body: JSON.stringify(payload) });
    const paymentId = String(payment?.id || '');
    if (!/^[1-9]\d*$/.test(paymentId) || String(payment.external_reference) !== String(id) ||
        String(payment.collector_id) !== String(account.id) || payment.currency_id !== 'BRL' ||
        payment.payment_type_id !== 'credit_card' || Number(payment.transaction_amount) !== amount ||
        payment.metadata?.store_payment_attempt_id !== attempt.id) throw new Error('Invalid payment response');
    if (payment.status === 'approved') {
      await reconcileMercadoPagoPayment(payment, paymentId);
      console.log('[process-mercadopago-payment] Verified payment reconciled');
      return storeJson({ success: true, status: 'approved', payment_id: paymentId, order_id: id });
    }
    const rejected = ['rejected','cancelled'].includes(payment.status);
    const { error: persistError } = await admin.from('store_mp_attempts').update({ payment_id: paymentId, state: rejected ? 'rejected' : 'pending' }).eq('id', attempt.id).in('state', ['prepared', 'pending']);
    if (persistError) throw new Error('Attempt persistence failed');
    console.log('[process-mercadopago-payment] Payment awaiting confirmation or declined');
    return storeJson({ success: false, status: rejected ? 'rejected' : 'pending', payment_id: paymentId, order_id: id, error: rejected ? 'Pagamento recusado. Verifique os dados ou escolha Pix.' : 'Pagamento em análise. Aguarde a confirmação; não faça um novo pagamento.' });
  } catch {
    console.error('[process-mercadopago-payment] Payment requires verification before retry');
    return storeJson({ success: false, code: 'payment_reconciliation_required', error: 'Não foi possível confirmar o pagamento. Verifique o pedido antes de tentar novamente.' }, 503);
  }
});
