// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { verifyTurnstile } from '../_shared/turnstile.ts';

declare const Deno: any;
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const { email, captchaToken, captchaAction } = await req.json();
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return json({ error: 'Email inválido' }, 400);
    }
    if (captchaAction !== 'signup_send' && captchaAction !== 'signup_verify') {
      return json({ error: 'Captcha inválido' }, 400);
    }
    try {
      await verifyTurnstile(captchaToken, captchaAction, 'generate-token');
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const cleanEmail = email.trim().toLowerCase();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(cleanEmail));
    const emailHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    // O limite vem antes da consulta de conta para não revelar existência por respostas 429.
    const { data: claimed, error: claimError } = await supabase.rpc('claim_signup_request', { p_email_hash: emailHash });
    if (claimError) throw claimError;
    if (!claimed) return json({ error: 'Too many requests. Aguarde um minuto.' }, 429);

    // A resposta pública não espera a consulta de conta nem o provedor de email.
    EdgeRuntime.waitUntil((async () => {
      try {
        const { data: exists, error: existsError } = await supabase.rpc('get_auth_user_id_by_email', { p_email: cleanEmail });
        if (existsError) throw existsError;
        if (exists) return;
        const { error: invalidateError } = await supabase.from('email_links').update({ used: true })
          .eq('email', cleanEmail).eq('type', 'signup_otp').eq('used', false);
        if (invalidateError) throw invalidateError;
        const random = crypto.getRandomValues(new Uint32Array(1))[0];
        const code = String(100000 + random % 900000);
        const { error: insertError } = await supabase.from('email_links').insert({
          email: cleanEmail, token: code, type: 'signup_otp', used: false,
          expires_at: new Date(Date.now() + 600000).toISOString(),
        });
        if (insertError) throw insertError;
        const { data: sent, error: sendError } = await supabase.functions.invoke('send-email-via-resend', {
          body: { to: cleanEmail, subject: 'Seu código de verificação - DKCWB', type: 'otp', code },
        });
        if (sendError || sent?.success !== true) {
          await supabase.from('email_links').delete().eq('email', cleanEmail).eq('type', 'signup_otp').eq('token', code);
          throw new Error('Email delivery failed');
        }
        console.log('[generate-token] Signup verification email sent');
      } catch {
        console.error('[generate-token] Background verification delivery unavailable');
      }
    })());
    return json({ success: true });
  } catch {
    console.error('[generate-token] Request failed');
    return json({ error: 'Erro ao enviar código' }, 500);
  }
});
