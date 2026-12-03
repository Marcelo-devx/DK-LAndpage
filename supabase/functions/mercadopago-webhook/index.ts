// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeCors, storeJson, orderId } from '../_shared/store-auth.ts';
import { verifyMercadoPagoSignature, mercadoPagoAccount, mercadoPagoRequest, reconcileMercadoPagoPayment } from '../_shared/mercadopago.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  const url = new URL(req.url);
  if (req.method === 'GET' && url.pathname.endsWith('/health')) return storeJson({ status: 'ok', function: 'mercadopago-webhook' });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);
  try {
    // Nenhum log persistente ou consulta de pagamento antes da assinatura válida.
    if (!(await verifyMercadoPagoSignature(req))) return storeJson({ error: 'Invalid signature' }, 401);
    const body = await req.json();
    const paymentId = url.searchParams.get('data.id')!;
    if (body?.data?.id !== undefined && String(body.data.id) !== paymentId) return storeJson({ error: 'Notification mismatch' }, 400);
    const topic = body.type || url.searchParams.get('type');
    if (topic !== 'payment') return storeJson({ received: true, ignored: true });
    const payment = await mercadoPagoRequest('/v1/payments/' + paymentId);
    if (String(payment?.id) !== paymentId) throw new Error('Payment identity mismatch');
    if (payment.status !== 'approved') {
      // Uma recusa verificada libera somente a tentativa; não altera estoque/pontos/pedido.
      const attemptId = payment?.metadata?.store_payment_attempt_id;
      if (['rejected','cancelled'].includes(payment.status) && typeof attemptId === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attemptId)) {
        const account = await mercadoPagoAccount();
        if (String(payment.collector_id) !== String(account.id) || payment.currency_id !== 'BRL' || payment.payment_type_id !== 'credit_card') throw new Error('Payment mismatch');
        const admin = storeAdmin();
        const { error } = await admin.from('store_mp_attempts').update({ state: 'rejected', payment_id: paymentId })
          .eq('id', attemptId).eq('order_id', orderId(payment.external_reference)).eq('amount', payment.transaction_amount)
          .in('state', ['prepared','pending']).or('payment_id.is.null,payment_id.eq.' + paymentId);
        if (error) throw new Error('Attempt persistence failed');
      }
      console.log('[mercadopago-webhook] Signed notification awaits approval or is not approved');
      return storeJson({ received: true });
    }
    await reconcileMercadoPagoPayment(payment, paymentId);
    const { error: logError } = await storeAdmin().from('integration_logs').insert({
      event_type: 'mercadopago_payment_processed', status: 'processed', details: 'Verified payment reconciled',
      payload: { payment_id: paymentId, order_id: orderId(payment.external_reference) }, response_code: 200,
    });
    if (logError) console.warn('[mercadopago-webhook] Reconciliation log unavailable');
    console.log('[mercadopago-webhook] Signed payment reconciled');
    return storeJson({ received: true });
  } catch {
    // Sem confirmação de sucesso: o provedor pode repetir após falha transitória.
    console.error('[mercadopago-webhook] Notification requires retry/configuration or manual reconciliation');
    return storeJson({ received: false, error: 'Reconciliation unavailable' }, 503);
  }
});
