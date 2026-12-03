// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { claimOrderEmail, escapeHtml } from '../_shared/store-email.ts'
import { storeCors, storeJson } from '../_shared/store-auth.ts'

declare const Deno: any

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || 'https://jrlozhhvwqfmjtkmvukf.supabase.co'
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const FROM_EMAIL = Deno.env.get('RESEND_FROM_EMAIL') || 'CLUB DK <noreply@dkcwb.com>'

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

function buildEmailHtml(eventType: string, order: any, items: any[]): { subject: string; html: string } {
  const orderId = order?.id || '?'
  const total = Number(order?.total_price || 0).toFixed(2).replace('.', ',')
  const customerName = escapeHtml(order?.shipping_address?.first_name || 'Cliente')

  const itemsHtml = items.map((i: any) => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #f1f5f9;">${escapeHtml(i.name_at_purchase || '')}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #f1f5f9;text-align:center;">${escapeHtml(i.quantity || 1)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #f1f5f9;text-align:right;">R$ ${Number(i.price_at_purchase || 0).toFixed(2).replace('.', ',')}</td>
    </tr>
  `).join('')

  const baseStyle = `
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;margin:0;padding:0;}
    .wrap{max-width:600px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08);}
    .header{background:#0ea5e9;padding:32px 24px;text-align:center;}
    .logo{color:#fff;font-size:28px;font-weight:900;letter-spacing:-1px;text-transform:uppercase;}
    .logo span{color:#bae6fd;}
    .body{padding:32px 24px;}
    .badge{display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;}
    table{width:100%;border-collapse:collapse;}
    th{background:#f8fafc;padding:8px 12px;text-align:left;font-size:11px;text-transform:uppercase;color:#94a3b8;letter-spacing:.05em;}
    .total-row td{padding:12px;font-weight:700;font-size:18px;color:#0ea5e9;}
    .footer{background:#f8fafc;padding:20px 24px;text-align:center;color:#94a3b8;font-size:12px;}
  `

  if (eventType === 'order_paid') {
    return {
      subject: `✅ Pedido #${orderId} confirmado — CLUB DK`,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseStyle}</style></head><body>
        <div class="wrap">
          <div class="header"><div class="logo">CLUB<span>DK</span></div></div>
          <div class="body">
            <p style="color:#64748b;margin-bottom:4px;">Olá, <strong>${customerName}</strong>!</p>
            <h2 style="margin:0 0 16px;color:#0f172a;">Seu pagamento foi confirmado 🎉</h2>
            <p style="color:#64748b;">Pedido <strong>#${orderId}</strong> está em preparação.</p>
            <table style="margin:24px 0;">
              <thead><tr><th>Produto</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Valor</th></tr></thead>
              <tbody>${itemsHtml}</tbody>
              <tfoot><tr class="total-row"><td colspan="2">Total</td><td style="text-align:right;">R$ ${total}</td></tr></tfoot>
            </table>
            <p style="color:#64748b;font-size:14px;">Assim que seu pedido for embalado, você receberá outra notificação.</p>
          </div>
          <div class="footer">© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</div>
        </div>
      </body></html>`
    }
  }

  if (eventType === 'order_packed') {
    return {
      subject: `📦 Pedido #${orderId} embalado e pronto — CLUB DK`,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseStyle}</style></head><body>
        <div class="wrap">
          <div class="header"><div class="logo">CLUB<span>DK</span></div></div>
          <div class="body">
            <p style="color:#64748b;margin-bottom:4px;">Olá, <strong>${customerName}</strong>!</p>
            <h2 style="margin:0 0 16px;color:#0f172a;">Seu pedido está embalado 📦</h2>
            <p style="color:#64748b;">Pedido <strong>#${orderId}</strong> foi embalado e está aguardando entrega.</p>
            <table style="margin:24px 0;">
              <thead><tr><th>Produto</th><th style="text-align:center;">Qtd</th><th style="text-align:right;">Valor</th></tr></thead>
              <tbody>${itemsHtml}</tbody>
              <tfoot><tr class="total-row"><td colspan="2">Total</td><td style="text-align:right;">R$ ${total}</td></tr></tfoot>
            </table>
            <p style="color:#64748b;font-size:14px;">Em breve nosso entregador estará a caminho!</p>
          </div>
          <div class="footer">© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</div>
        </div>
      </body></html>`
    }
  }

  if (eventType === 'order_cancelled') {
    return {
      subject: `❌ Pedido #${orderId} foi cancelado — CLUB DK`,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseStyle}</style></head><body>
        <div class="wrap">
          <div class="header" style="background:#ef4444;"><div class="logo">CLUB<span>DK</span></div></div>
          <div class="body">
            <p style="color:#64748b;margin-bottom:4px;">Olá, <strong>${customerName}</strong>!</p>
            <h2 style="margin:0 0 16px;color:#0f172a;">Pedido #${orderId} cancelado</h2>
            <p style="color:#64748b;">Seu pedido foi cancelado. Se tiver dúvidas, entre em contato com nosso suporte pelo WhatsApp.</p>
          </div>
          <div class="footer">© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</div>
        </div>
      </body></html>`
    }
  }

  return {
    subject: `Atualização do Pedido #${orderId} — CLUB DK`,
    html: `<p>Seu pedido #${orderId} foi atualizado.</p>`
  }
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);
  let deliveryId: string | null = null;
  try {
    const body = await req.json();
    if (body.event_type === 'keep_alive_ping') return storeJson({ success: false, reason: 'keep_alive' });
    const claim = await claimOrderEmail(req, body);
    if (!claim) return storeJson({ error: 'Acesso negado.' }, 403);
    if (!claim.claimed) return storeJson({ success: false, reason: claim.delivery.sent_at ? 'already_sent' : 'processing' });
    deliveryId = claim.delivery.id;
    if (!RESEND_API_KEY) throw new Error('Email provider not configured');
    const orderId = claim.delivery.order_id;
    const eventType = claim.delivery.event_type;
    const { data: order, error: orderError } = await supabase.from('orders')
      .select('id,total_price,shipping_cost,donation_amount,status,delivery_status,payment_method,shipping_address,guest_email,user_id').eq('id', orderId).single();
    if (orderError || !order) throw new Error('Order query failed');
    if ((eventType === 'order_paid' && !['Aguardando Coleta','Embalado','Em Rota','Entregue'].includes(order.delivery_status)) ||
        (eventType === 'order_packed' && !['Embalado','Em Rota','Entregue'].includes(order.delivery_status)) ||
        (eventType === 'order_cancelled' && order.status !== 'Cancelado')) throw new Error('Event inconsistent with order');
    const { data: items, error: itemsError } = await supabase.from('order_items')
      .select('name_at_purchase,quantity,price_at_purchase').eq('order_id', orderId);
    if (itemsError) throw new Error('Items query failed');
    let toEmail = order.shipping_address?.email || order.guest_email || null;
    if (order.user_id) {
      const { data, error } = await supabase.auth.admin.getUserById(order.user_id);
      if (error) throw new Error('Recipient query failed');
      toEmail = data.user?.email || toEmail;
    }
    if (!toEmail) throw new Error('Recipient missing');
    const { subject, html } = buildEmailHtml(eventType, order, items || []);
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': 'store-email-' + deliveryId },
      body: JSON.stringify({ from: FROM_EMAIL, to: [toEmail], subject, html }),
      signal: AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Email delivery failed');
    const sentAt = new Date().toISOString();
    const { error: deliveryError } = await supabase.from('store_email_deliveries').update({ state: 'sent', sent_at: sentAt }).eq('id', deliveryId);
    if (deliveryError) throw new Error('Delivery persistence failed');
    const sentColumn = { order_paid: 'email_order_paid_sent_at', order_packed: 'email_order_packed_sent_at', order_cancelled: 'email_order_cancelled_sent_at' }[eventType as 'order_paid' | 'order_packed' | 'order_cancelled'];
    const { error: flagError } = await supabase.from('orders').update({ [sentColumn]: sentAt }).eq('id', orderId);
    if (flagError) console.warn('[send-order-email] Sent timestamp requires reconciliation');
    const { error: logError } = await supabase.from('integration_logs').insert({ event_type: 'email_' + eventType, status: 'success', details: 'Order email delivered', payload: { order_id: orderId, delivery_id: deliveryId }, response_code: response.status });
    if (logError) console.warn('[send-order-email] Delivery log unavailable');
    console.log('[send-order-email] Authorized delivery completed');
    return storeJson({ success: true });
  } catch {
    if (deliveryId) await supabase.from('store_email_deliveries').update({ state: 'failed' }).eq('id', deliveryId).is('sent_at', null);
    console.error('[send-order-email] Delivery unavailable; reconciliation/retry required');
    return storeJson({ error: 'Envio temporariamente indisponível.' }, 503);
  }
});
