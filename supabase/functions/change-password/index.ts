// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { dataApiServerFetch } from '../_shared/data-api-gateway-access.ts';

declare const Deno: { env: { get: (name: string) => string | undefined } };
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const token = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json({ error: 'Sessão inválida ou expirada.' }, 401);
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      console.error('[change-password] Server configuration missing');
      return json({ error: 'Atualização de senha temporariamente indisponível.' }, 503);
    }
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` }, fetch: dataApiServerFetch },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser(token);
    if (userError || !user) return json({ error: 'Sessão inválida ou expirada.' }, 401);
    const { data: blocked, error: blockedError } = await userClient.rpc('is_account_blocked');
    if (blockedError) return json({ error: 'Não foi possível validar a conta agora.' }, 503);
    if (blocked !== false) return json({ error: 'Esta conta não pode alterar a senha. Entre em contato com o suporte.' }, 403);

    const { password } = await req.json();
    if (typeof password !== 'string' || password.length < 8 || new TextEncoder().encode(password).length > 72 ||
        !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      return json({ error: 'Use de 8 a 72 bytes, com letra maiúscula, número e caractere especial.', code: 'password_weak' }, 400);
    }
    // Identidade verificada e bloqueio checado antes de usar acesso privilegiado.
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, { password });
    if (updateError) {
      const compromised = /pwned|breach/i.test(updateError.message);
      console.warn('[change-password] Password update rejected', { code: updateError.code, status: updateError.status });
      return json({
        error: compromised ? 'Senha encontrada em vazamentos de dados!' : 'Não foi possível atualizar a senha. Confira os requisitos e tente novamente.',
        code: compromised ? 'password_pwned' : 'password_weak',
      }, 422);
    }
    const { error: profileError } = await admin.from('profiles').update({ must_change_password: false }).eq('id', user.id);
    if (profileError) console.error('[change-password] Password changed but profile flag could not be cleared');
    console.log('[change-password] Verified password update completed');
    return json({ success: true, profileUpdated: !profileError });
  } catch {
    console.error('[change-password] Password update could not be completed');
    return json({ error: 'Não foi possível atualizar a senha agora.' }, 500);
  }
});
