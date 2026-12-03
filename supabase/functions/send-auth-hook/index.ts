// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
// @ts-ignore
import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0"
import { escapeHtml } from '../_shared/store-email.ts';
import { sha256 } from '../_shared/store-auth.ts';

declare const Deno: any;

// Templates de email
const templates = {
  otp: (code: string) => `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Código de Verificação</title></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;margin:0;padding:0;background:#f8fafc;">
      <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="text-align:center;padding:30px 0;border-bottom:3px solid #0ea5e9;">
          <div style="font-size:32px;font-weight:900;text-transform:uppercase;letter-spacing:-1px;">CLUB<span style="color:#0ea5e9;">DK</span></div>
        </div>
        <div style="padding:40px 20px;text-align:center;background:#fff;border-radius:0 0 12px 12px;">
          <h2 style="font-size:24px;margin-bottom:20px;color:#0f172a;">Seu Código de Verificação</h2>
          <p style="color:#64748b;">Use o código abaixo para confirmar sua conta:</p>
          <div style="background:#fff;border:2px solid #0ea5e9;color:#000;padding:25px;border-radius:12px;font-size:36px;font-weight:800;letter-spacing:8px;margin:30px auto;max-width:300px;">${code}</div>
          <p style="color:#64748b;margin-top:20px;">Este código expirará em 10 minutos.</p>
          <p style="color:#94a3b8;font-size:14px;">Se você não solicitou este código, pode ignorar este email.</p>
        </div>
        <div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;margin-top:10px;">
          <p>© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</p>
        </div>
      </div>
    </body></html>
  `,

  confirmEmail: (link: string) => `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Confirme seu E-mail</title></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;margin:0;padding:0;background:#f8fafc;">
      <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="text-align:center;padding:30px 0;border-bottom:3px solid #0ea5e9;">
          <div style="font-size:32px;font-weight:900;text-transform:uppercase;letter-spacing:-1px;">CLUB<span style="color:#0ea5e9;">DK</span></div>
        </div>
        <div style="padding:40px 20px;text-align:center;background:#fff;border-radius:0 0 12px 12px;">
          <h2 style="font-size:24px;margin-bottom:20px;color:#0f172a;">Confirme seu E-mail</h2>
          <p style="color:#64748b;">Clique no botão abaixo para confirmar seu endereço de e-mail:</p>
          <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#0ea5e9 0%,#0284c7 100%);color:white;padding:16px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;margin:30px 0;">Confirmar E-mail</a>
          <p style="color:#64748b;margin-top:20px;font-size:13px;">Ou copie e cole este link no seu navegador:</p>
          <p style="color:#64748b;font-size:12px;word-break:break-all;">${link}</p>
          <p style="color:#94a3b8;font-size:14px;margin-top:20px;">Se você não criou uma conta, pode ignorar este email.</p>
        </div>
        <div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;margin-top:10px;">
          <p>© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</p>
        </div>
      </div>
    </body></html>
  `,

  passwordRecovery: (link: string) => `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Redefinir Senha</title></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;margin:0;padding:0;background:#f8fafc;">
      <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="text-align:center;padding:30px 0;border-bottom:3px solid #0ea5e9;">
          <div style="font-size:32px;font-weight:900;text-transform:uppercase;letter-spacing:-1px;">CLUB<span style="color:#0ea5e9;">DK</span></div>
        </div>
        <div style="padding:40px 20px;text-align:center;background:#fff;border-radius:0 0 12px 12px;">
          <h2 style="font-size:24px;margin-bottom:20px;color:#0f172a;">Redefinir sua Senha</h2>
          <p style="color:#64748b;">Recebemos uma solicitação para redefinir sua senha. Clique no botão abaixo:</p>
          <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#0ea5e9 0%,#0284c7 100%);color:white;padding:16px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;margin:30px 0;">Redefinir Senha</a>
          <p style="color:#64748b;margin-top:20px;font-size:13px;">Ou copie e cole este link no seu navegador:</p>
          <p style="color:#64748b;font-size:12px;word-break:break-all;">${link}</p>
          <p style="color:#94a3b8;font-size:14px;margin-top:20px;">Este link expirará em 1 hora. Se você não solicitou esta redefinição, pode ignorar este email.</p>
        </div>
        <div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;margin-top:10px;">
          <p>© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</p>
        </div>
      </div>
    </body></html>
  `,

  magicLink: (link: string) => `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Link de Acesso</title></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;margin:0;padding:0;background:#f8fafc;">
      <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="text-align:center;padding:30px 0;border-bottom:3px solid #0ea5e9;">
          <div style="font-size:32px;font-weight:900;text-transform:uppercase;letter-spacing:-1px;">CLUB<span style="color:#0ea5e9;">DK</span></div>
        </div>
        <div style="padding:40px 20px;text-align:center;background:#fff;border-radius:0 0 12px 12px;">
          <h2 style="font-size:24px;margin-bottom:20px;color:#0f172a;">Seu Link de Acesso</h2>
          <p style="color:#64748b;">Clique no botão abaixo para acessar sua conta:</p>
          <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#0ea5e9 0%,#0284c7 100%);color:white;padding:16px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;margin:30px 0;">Acessar Minha Conta</a>
          <p style="color:#64748b;margin-top:20px;font-size:13px;">Ou copie e cole este link no seu navegador:</p>
          <p style="color:#64748b;font-size:12px;word-break:break-all;">${link}</p>
          <p style="color:#94a3b8;font-size:14px;margin-top:20px;">Este link expirará em 1 hora.</p>
        </div>
        <div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;margin-top:10px;">
          <p>© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</p>
        </div>
      </div>
    </body></html>
  `,

  emailChange: (link: string) => `
    <!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Confirme Alteração de E-mail</title></head>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.6;color:#333;margin:0;padding:0;background:#f8fafc;">
      <div style="max-width:600px;margin:0 auto;padding:20px;">
        <div style="text-align:center;padding:30px 0;border-bottom:3px solid #0ea5e9;">
          <div style="font-size:32px;font-weight:900;text-transform:uppercase;letter-spacing:-1px;">CLUB<span style="color:#0ea5e9;">DK</span></div>
        </div>
        <div style="padding:40px 20px;text-align:center;background:#fff;border-radius:0 0 12px 12px;">
          <h2 style="font-size:24px;margin-bottom:20px;color:#0f172a;">Confirme a Alteração de E-mail</h2>
          <p style="color:#64748b;">Clique no botão abaixo para confirmar a alteração do seu endereço de e-mail:</p>
          <a href="${link}" style="display:inline-block;background:linear-gradient(135deg,#0ea5e9 0%,#0284c7 100%);color:white;padding:16px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;margin:30px 0;">Confirmar Alteração</a>
          <p style="color:#64748b;margin-top:20px;font-size:13px;">Ou copie e cole este link no seu navegador:</p>
          <p style="color:#64748b;font-size:12px;word-break:break-all;">${link}</p>
          <p style="color:#94a3b8;font-size:14px;margin-top:20px;">Se você não solicitou esta alteração, entre em contato com o suporte imediatamente.</p>
        </div>
        <div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0;margin-top:10px;">
          <p>© ${new Date().getFullYear()} CLUB DK. Todos os direitos reservados.</p>
        </div>
      </div>
    </body></html>
  `,
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const apiKey = Deno.env.get('RESEND_API_KEY')
    const fromEmail = Deno.env.get('RESEND_FROM_EMAIL') || 'CLUB DK <noreply@dkcwb.com>'
    const hookSecret = (Deno.env.get('SEND_EMAIL_HOOK_SECRET') || '').trim()

    // Este hook não faz parte do envio direto usado pela loja. Sem segredo, fica fechado.
    if (!hookSecret || !apiKey) {
      console.warn('[send-auth-hook] Hook disabled: required configuration unavailable')
      return new Response(JSON.stringify({ error: 'Hook unavailable', code: 'auth_hook_disabled' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    const payload = await req.text()
    const headers = Object.fromEntries(req.headers)

    let user: any
    let email_data: any
    try {
      const secret = hookSecret.replace(/^v1,whsec_/, '').replace(/^whsec_/, '')
      const wh = new Webhook(secret)
      const verified = wh.verify(payload, headers) as any
      user = verified.user
      email_data = verified.email_data
    } catch {
      console.warn('[send-auth-hook] Signature rejected')
      return new Response(JSON.stringify({ error: 'Invalid signature' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    if (!user?.email || !email_data) {
      console.error('[send-auth-hook] payload inválido')
      return new Response(JSON.stringify({ error: 'Invalid payload' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const toEmail = user.email
    const actionType = email_data.email_action_type
    const token = email_data.token || ''
    const tokenHash = email_data.token_hash || ''
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    // Reautenticação usa somente OTP; não exige callback. Links exigem destino explícito.
    const verificationLink = (hash: string, type: string) => {
      if (!supabaseUrl || typeof hash !== 'string' || !hash || hash.length > 1024 ||
          typeof email_data.redirect_to !== 'string' || email_data.redirect_to.length > 2048) throw new Error('Invalid link payload')
      const callback = new URL(email_data.redirect_to)
      if (!['https:', 'http:'].includes(callback.protocol) || callback.username || callback.password ||
          (type === 'recovery' && callback.pathname !== '/reset-password')) throw new Error('Invalid callback')
      const link = new URL('/auth/v1/verify', supabaseUrl)
      if (link.protocol !== 'https:' || link.username || link.password) throw new Error('Invalid auth origin')
      link.searchParams.set('token', hash)
      link.searchParams.set('type', type)
      // O destino assinado é mantido; Supabase Auth aplica sua allowlist no retorno.
      link.searchParams.set('redirect_to', callback.href)
      return escapeHtml(link.href)
    }
    const webhookId = req.headers.get('webhook-id')!
    const deliveryKey = `auth-hook-${await sha256(webhookId)}`

    let subject = ''
    let html = ''

    switch (actionType) {
      case 'signup': {
        subject = 'Confirme seu e-mail - CLUB DK'
        html = templates.confirmEmail(verificationLink(tokenHash, 'signup'))
        break
      }
      case 'recovery': {
        subject = 'Redefinir senha - CLUB DK'
        html = templates.passwordRecovery(verificationLink(tokenHash, 'recovery'))
        break
      }
      case 'magiclink': {
        subject = 'Seu link de acesso - CLUB DK'
        html = templates.magicLink(verificationLink(tokenHash, 'magiclink'))
        break
      }
      case 'invite': {
        subject = 'Você foi convidado - CLUB DK'
        html = templates.magicLink(verificationLink(tokenHash, 'invite'))
        break
      }
      case 'email_change': {
        const tokenHashNew = email_data.token_hash_new || ''
        const newEmail = user.new_email
        if (typeof newEmail !== 'string' || !newEmail) {
          return new Response(JSON.stringify({ error: 'Invalid email change payload' }), {
            status: 400, headers: { 'Content-Type': 'application/json' },
          })
        }
        // Os nomes dos hashes são invertidos no contrato oficial do Supabase.
        const newLink = verificationLink(tokenHash, 'email_change')
        if (tokenHashNew) {
          const currentLink = verificationLink(tokenHashNew, 'email_change')
          await sendEmail(apiKey, fromEmail, toEmail, 'Confirme a alteração de e-mail - CLUB DK', templates.emailChange(currentLink), `${deliveryKey}-current`)
        }
        await sendEmail(apiKey, fromEmail, newEmail, 'Confirme seu novo e-mail - CLUB DK', templates.emailChange(newLink), `${deliveryKey}-new`)
        console.log('[send-auth-hook] Verified email change delivery completed')
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      case 'reauthentication': {
        if (typeof token !== 'string' || !/^\d{6,10}$/.test(token)) {
          return new Response(JSON.stringify({ error: 'Invalid verification code' }), {
            status: 400, headers: { 'Content-Type': 'application/json' },
          })
        }
        subject = 'Código de verificação - CLUB DK'
        html = templates.otp(escapeHtml(token))
        break
      }
      default:
        return new Response(JSON.stringify({ error: 'Unsupported email action' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        })
    }

    await sendEmail(apiKey, fromEmail, toEmail, subject, html, `${deliveryKey}-primary`)
    console.log('[send-auth-hook] Verified auth email delivered')
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

  } catch {
    console.error('[send-auth-hook] Verified request could not be completed')
    return new Response(JSON.stringify({ error: 'Auth email temporarily unavailable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  }
})

async function sendEmail(apiKey: string, from: string, to: string, subject: string, html: string, deliveryKey: string): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': deliveryKey,
    },
    body: JSON.stringify({ from, to: [to], subject, html }),
    signal: AbortSignal.timeout(15000),
  })
  await res.body?.cancel()
  if (!res.ok) throw new Error('Auth email delivery failed')
}
