// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { verifyTurnstile } from '../_shared/turnstile.ts';
import { sha256 } from '../_shared/store-auth.ts';

declare const Deno: { env: { get: (name: string) => string | undefined } };
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const accepted = () => json({ success: true, message: 'Se houver uma conta elegível, você receberá um link para redefinir a senha.' });

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let ownRequest = false;

  try {
    const { email, captchaToken, redirectTo } = await req.json();
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return json({ error: 'E-mail inválido.' }, 400);
    }
    let callback: URL;
    try {
      if (typeof redirectTo !== 'string' || redirectTo.length > 2048) throw new Error('Invalid callback');
      callback = new URL(redirectTo);
      if (!['https:', 'http:'].includes(callback.protocol) || callback.username || callback.password ||
          callback.pathname !== '/reset-password' || callback.search || callback.hash) throw new Error('Invalid callback');
    } catch {
      return json({ error: 'URL de recuperação inválida.' }, 400);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      console.error('[forgot-password] Server configuration missing');
      return json({ error: 'Recuperação temporariamente indisponível.' }, 503);
    }
    const cleanEmail = email.trim().toLowerCase();

    if (captchaToken) {
      try {
        await verifyTurnstile(captchaToken, 'forgot_password', 'forgot-password');
      } catch {
        return json({ error: 'Captcha obrigatório, inválido ou expirado. Faça a verificação novamente.' }, 400);
      }
    } else {
      // Sem CAPTCHA, somente uma sessão verificada pode solicitar para o próprio e-mail.
      const match = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i);
      if (!match) return json({ error: 'Conclua a verificação de segurança.' }, 401);
      const userClient = createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: { user }, error } = await userClient.auth.getUser(match[1]);
      if (error || !user?.email || user.email.toLowerCase() !== cleanEmail) {
        return json({ error: 'Conclua a verificação de segurança ou entre novamente na sua conta.' }, 401);
      }
      ownRequest = true;
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    // Mesmo cooldown para emails existentes/inexistentes, antes da consulta de conta.
    const { data: requestClaimed, error: requestError } = await admin.rpc('claim_signup_request', {
      p_email_hash: await sha256(`recovery:${cleanEmail}`),
    });
    if (requestError) throw new Error('Request cooldown unavailable');
    if (!requestClaimed) return accepted();

    let deliveryStage = 'account_lookup';
    const deliverRecovery = async () => {
      console.log('[forgot-password] Recovery delivery started');
      const { data: userId, error: lookupError } = await admin.rpc('get_auth_user_id_by_email', { p_email: cleanEmail });
      if (lookupError) {
        console.error('[forgot-password] Account lookup failed', { code: lookupError.code });
        throw new Error('Account lookup unavailable');
      }
      if (!userId) return accepted();

      deliveryStage = 'eligibility_check';
      const [{ data: profile, error: profileError }, { data: blocked, error: blockedError }] = await Promise.all([
        admin.from('profiles').select('is_blocked').eq('id', userId).maybeSingle(),
        admin.from('security_blocked_accounts').select('user_id').eq('user_id', userId).maybeSingle(),
      ]);
      if (profileError || blockedError) {
        console.error('[forgot-password] Eligibility check failed', { profileCode: profileError?.code, blockedCode: blockedError?.code });
        throw new Error('Eligibility check unavailable');
      }
      if (!profile || profile.is_blocked || blocked) return accepted();

      deliveryStage = 'recovery_cooldown';
      const { data: claimed, error: claimError } = await admin.rpc('claim_password_recovery_request', { p_user_id: userId });
      if (claimError) {
        console.error('[forgot-password] Recovery cooldown failed', { code: claimError.code });
        throw new Error('Recovery cooldown unavailable');
      }
      if (!claimed) return accepted();

      deliveryStage = 'link_generation';
      const { data: link, error: linkError } = await admin.auth.admin.generateLink({
        type: 'recovery', email: cleanEmail, options: { redirectTo: callback.href },
      });
      if (linkError || !link.properties?.action_link) throw new Error('Recovery link generation failed');
      const actionLink = new URL(link.properties.action_link);
      // O Auth valida a allowlist de redirects. Não enviar links que caiam no Site URL de fallback.
      if (actionLink.origin !== new URL(supabaseUrl).origin ||
          actionLink.pathname !== '/auth/v1/verify' ||
          actionLink.searchParams.get('type') !== 'recovery' ||
          actionLink.searchParams.get('redirect_to') !== callback.href) {
        let returnedCallbackOrigin: string | null = null;
        let returnedCallbackPath: string | null = null;
        try {
          const returnedCallback = new URL(actionLink.searchParams.get('redirect_to') || '');
          returnedCallbackOrigin = returnedCallback.origin;
          returnedCallbackPath = returnedCallback.pathname;
        } catch { /* Callback ausente ou inválido; não registrar seu conteúdo. */ }
        console.error('[forgot-password] Recovery callback not accepted by Auth', {
          authOriginMatches: actionLink.origin === new URL(supabaseUrl).origin,
          actionPathMatches: actionLink.pathname === '/auth/v1/verify',
          recoveryTypeMatches: actionLink.searchParams.get('type') === 'recovery',
          callbackMatches: actionLink.searchParams.get('redirect_to') === callback.href,
          expectedAuthOrigin: new URL(supabaseUrl).origin,
          returnedAuthOrigin: actionLink.origin,
          returnedActionPath: actionLink.pathname,
          requestedCallbackOrigin: callback.origin,
          requestedCallbackPath: callback.pathname,
          returnedCallbackOrigin,
          returnedCallbackPath,
        });
        return ownRequest ? json({ error: 'O endereço de recuperação desta loja precisa ser autorizado no Supabase.' }, 503) : accepted();
      }

      deliveryStage = 'email_provider';
      const { data: sent, error: sendError } = await admin.functions.invoke('send-email-via-resend', {
        body: { to: cleanEmail, subject: 'Redefinir sua senha - DKCWB', type: 'password_reset', resetLink: actionLink.href },
      });
      if (sendError || sent?.error || sent?.success !== true) throw new Error('Recovery email delivery failed');
      console.log('[forgot-password] Recovery link delivered; password unchanged');
      return accepted();
    };

    if (ownRequest) return await deliverRecovery();
    EdgeRuntime.waitUntil(deliverRecovery().catch(() => {
      console.error('[forgot-password] Background recovery delivery unavailable', { stage: deliveryStage });
    }));
    return accepted();
  } catch {
    // Falhas de entrega também não revelam contas em solicitações públicas.
    console.error('[forgot-password] Recovery request could not be completed');
    return ownRequest
      ? json({ error: 'Não foi possível enviar o link agora. Sua senha não foi alterada. Aguarde um minuto e tente novamente.' }, 503)
      : accepted();
  }
});
