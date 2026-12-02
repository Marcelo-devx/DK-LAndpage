// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { verifyTurnstile } from '../_shared/turnstile.ts';

declare const Deno: any;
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
    const { email, code, captchaToken } = await req.json();
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return json({ error: 'Email ou código inválido' }, 400);
    }
    try {
      await verifyTurnstile(captchaToken, 'signup_verify', 'create-user');
    } catch (error) {
      return json({ error: (error as Error).message }, 400);
    }
    const supabase = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const cleanEmail = email.trim().toLowerCase();

    // Consumo atômico: a mesma prova não pode criar/autenticar duas contas em chamadas concorrentes.
    const { data: consumed, error: tokenError } = await supabase.from('email_links')
      .update({ used: true }).eq('email', cleanEmail).eq('type', 'signup_otp')
      .eq('token', code).eq('used', false).gt('expires_at', new Date().toISOString())
      .select('id');
    if (tokenError) throw tokenError;
    if (!consumed?.length) return json({ error: 'Código incorreto, expirado ou já utilizado.' }, 400);

    const { data: existingId, error: lookupError } = await supabase.rpc('get_auth_user_id_by_email', { p_email: cleanEmail });
    if (lookupError) throw lookupError;
    if (existingId) return json({ error: 'Email already registered' }, 409);

    // Uma UUID mantém a senha aleatória abaixo do limite de 72 bytes do Supabase Auth.
    const password = `Dk!${crypto.randomUUID()}`;
    const { data: created, error: createError } = await supabase.auth.admin.createUser({
      email: cleanEmail, password, email_confirm: true,
    });
    if (createError) {
      console.error('[create-user] Account creation failed', { message: createError.message, status: createError.status, code: createError.code });
      const { error: restoreError } = await supabase.from('email_links')
        .update({ used: false }).in('id', consumed.map((token: { id: string }) => token.id))
        .gt('expires_at', new Date().toISOString());
      if (restoreError) console.error('[create-user] Failed to restore signup code', { message: restoreError.message });
      return json({ error: 'Erro ao criar conta. Tente novamente.' }, 500);
    }
    const { error: profileError } = await supabase.from('profiles')
      .update({ must_change_password: true }).eq('id', created.user.id);
    if (profileError) throw profileError;

    // A sessão é emitida só depois de verificar CAPTCHA e posse do e-mail na mesma requisição.
    const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
      type: 'magiclink', email: cleanEmail,
    });
    if (linkError || !link.properties?.hashed_token) throw linkError || new Error('Missing session token');
    console.log('[create-user] Verified signup completed');
    return json({ success: true, token_hash: link.properties.hashed_token });
  } catch (error) {
    console.error('[create-user] Request failed', { message: (error as Error).message });
    return json({ error: 'Erro ao criar conta. Tente novamente.' }, 500);
  }
});
