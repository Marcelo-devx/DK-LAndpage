import { storeAdmin, orderId } from './store-auth.ts';
declare const Deno: { env: { get(name: string): string | undefined } };

export async function mercadoPagoConfiguration() {
  const publicKey = Deno.env.get('MERCADOPAGO_PUBLIC_KEY')?.trim() || '';
  const configured = !!Deno.env.get('MERCADOPAGO_ACCESS_TOKEN')?.trim() &&
    !!Deno.env.get('MERCADOPAGO_WEBHOOK_SECRET')?.trim() &&
    /^[1-9]\d*$/.test(Deno.env.get('MERCADOPAGO_COLLECTOR_ID')?.trim() || '') &&
    /^(APP_USR|TEST)-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(publicKey);
  if (!configured) return { enabled: false, public_key: null };
  const { data, error } = await storeAdmin().from('app_settings')
    .select('value').eq('key', 'mercadopago_card_enabled').maybeSingle();
  const enabled = !error && data?.value === 'true';
  return { enabled, public_key: enabled ? publicKey : null };
}
export function mercadoPagoToken(): string {
  const token = Deno.env.get('MERCADOPAGO_ACCESS_TOKEN')?.trim();
  if (!token) throw new Error('Payment provider not configured');
  return token;
}
export async function mercadoPagoRequest(path: string, init: RequestInit = {}): Promise<any> {
  const method = init.method || 'GET';
  const readAllowed = method === 'GET' &&
    (path === '/users/me' || path === '/v1/payment_methods' || /^\/v1\/payments\/[1-9]\d*$/.test(path)) && !init.body;
  const createAllowed = method === 'POST' && path === '/v1/payments';
  if (!readAllowed && !createAllowed) throw new Error('Payment provider operation forbidden');
  const headers = new Headers({ Authorization: 'Bearer ' + mercadoPagoToken(), 'Content-Type': 'application/json' });
  if (createAllowed) {
    if (!(await mercadoPagoConfiguration()).enabled) throw new Error('Card payments disabled');
    const idempotencyKey = new Headers(init.headers).get('X-Idempotency-Key') || '';
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(idempotencyKey) || typeof init.body !== 'string') throw new Error('Invalid payment creation');
    const payload = JSON.parse(init.body);
    const allowed = ['token', 'payment_method_id', 'installments', 'transaction_amount', 'external_reference', 'capture', 'statement_descriptor', 'notification_url', 'payer', 'issuer_id', 'metadata'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(key => !allowed.includes(key)) ||
      typeof payload.token !== 'string' || !payload.token || payload.capture !== true || !orderId(payload.external_reference)) throw new Error('Invalid payment creation');
    headers.set('X-Idempotency-Key', idempotencyKey);
  }
  // Nenhuma URL, método, credencial ou redirecionamento vindo do chamador é repassado.
  const response = await fetch('https://api.mercadopago.com' + path, {
    method, body: createAllowed ? init.body : undefined, headers,
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Payment provider request failed');
  }
  return response.json();
}
export async function mercadoPagoAccount(): Promise<any> {
  const account = await mercadoPagoRequest('/users/me');
  const expected = Deno.env.get('MERCADOPAGO_COLLECTOR_ID')?.trim();
  if (!expected || !/^[1-9]\d*$/.test(expected) || String(account?.id) !== expected) throw new Error('Collector configuration mismatch');
  return account;
}
export async function verifyMercadoPagoSignature(req: Request): Promise<boolean> {
  const secret = Deno.env.get('MERCADOPAGO_WEBHOOK_SECRET');
  if (!secret) throw new Error('Webhook signature secret not configured');
  const signature = req.headers.get('x-signature') || '';
  const requestId = req.headers.get('x-request-id') || '';
  const id = new URL(req.url).searchParams.get('data.id') || '';
  if (!/^[1-9]\d*$/.test(id) || !/^[a-zA-Z0-9-]{1,128}$/.test(requestId)) return false;
  const parts = signature.split(',').map(part => part.trim().split('='));
  if (parts.length !== 2 || parts.filter(([key]) => key === 'ts').length !== 1 || parts.filter(([key]) => key === 'v1').length !== 1) return false;
  const ts = parts.find(([key]) => key === 'ts')?.[1] || '';
  const v1 = parts.find(([key]) => key === 'v1')?.[1] || '';
  if (!/^\d{10}(\d{3})?$/.test(ts) || !/^[a-f0-9]{64}$/i.test(v1)) return false;
  const timestamp = Number(ts) * (ts.length === 10 ? 1000 : 1);
  if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = new Uint8Array(v1.match(/.{2}/g)!.map(byte => parseInt(byte, 16)));
  const manifest = `id:${id};request-id:${requestId};ts:${ts};`;
  return crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(manifest));
}
export async function reconcileMercadoPagoPayment(payment: any, expectedPaymentId: string): Promise<void> {
  const id = orderId(payment?.external_reference);
  if (!id || String(payment?.id) !== expectedPaymentId || payment?.status !== 'approved' ||
      payment?.currency_id !== 'BRL' || payment?.payment_type_id !== 'credit_card' ||
      payment?.captured !== true || Number(payment?.transaction_amount_refunded || 0) !== 0 ||
      !Number.isFinite(Number(payment?.transaction_amount)) || Number(payment.transaction_amount) <= 0) throw new Error('Payment mismatch');
  const account = await mercadoPagoAccount();
  if (!orderId(account?.id) || String(payment.collector_id) !== String(account.id)) throw new Error('Collector mismatch');
  const attemptId = payment?.metadata?.store_payment_attempt_id ?? null;
  if (attemptId !== null && (typeof attemptId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(attemptId))) throw new Error('Attempt mismatch');
  if (payment?.metadata?.store_order_id !== undefined && String(payment.metadata.store_order_id) !== String(id)) throw new Error('Order mismatch');
  const { error } = await storeAdmin().rpc('settle_store_mp_payment', {
    p_order_id: id, p_payment_id: expectedPaymentId, p_amount: payment.transaction_amount,
    p_collector_id: String(account.id), p_attempt_id: attemptId,
  });
  if (error) throw new Error('Payment requires reconciliation');
}
