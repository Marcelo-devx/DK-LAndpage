// @ts-ignore
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
// @ts-ignore
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { verifyTurnstile } from '../_shared/turnstile.ts';

declare const Deno: any;
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);
  try {
    const { email, code, captchaToken } = await req.json();
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      return json({ success: false, error: 'Email ou código inválido.' }, 400);
    }
    try {
      await verifyTurnstile(captchaToken, 'signup_verify', 'validate-token');
    } catch {
      return json({ success: false, error: 'Verificação de segurança inválida ou expirada.' }, 400);
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    // A rota legada também usa limite de tentativas e consumo atômico, sem consultar ou registrar códigos.
    const { data, error } = await admin.rpc('consume_signup_code', {
      p_email: email.trim().toLowerCase(), p_code: code.trim(),
    });
    if (error) throw error;
    if (data?.status === 'limited') return json({ success: false, error: 'Solicite um novo código após aguardar um minuto.' }, 429);
    if (data?.status !== 'valid') return json({ success: false, error: 'Código incorreto, expirado ou já utilizado.' });
    console.log('[validate-token] Verification completed');
    return json({ success: true });
  } catch {
    console.error('[validate-token] Verification unavailable');
    return json({ success: false, error: 'Erro interno ao validar código.' }, 500);
  }
});
