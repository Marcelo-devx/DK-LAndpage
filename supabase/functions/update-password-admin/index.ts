// redeploy: 2026-12-03T16:38:07.106Z — republicação solicitada; disponibilidade verificada separadamente
// @ts-ignore
import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { sha256 } from '../_shared/store-auth.ts';

declare const Deno: any;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

// Sempre retorna 200 para o SDK não lançar "non-2xx status code"
const ok = (data: object) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const friendlyPasswordError = (errBody: any): { error: string; code: string } => {
  // Supabase retorna: { error_code: "weak_password", msg: "...", weak_password: { reasons: ["pwned"] } }
  const errorCode = errBody?.error_code || '';
  const reasons: string[] = errBody?.weak_password?.reasons || [];
  const rawMsg = (errBody?.msg || errBody?.message || errBody?.error_description || errBody?.error || '').toLowerCase();

  const isPwned = reasons.includes('pwned') || rawMsg.includes('pwned') || rawMsg.includes('haveibeenpwned') || rawMsg.includes('leaked');
  const isWeak = errorCode === 'weak_password' || rawMsg.includes('weak') || rawMsg.includes('easy to guess') || rawMsg.includes('too common');

  if (isPwned) {
    return {
      error: 'Esta senha foi encontrada em vazamentos de dados públicos. Por segurança, escolha uma senha diferente e mais segura.',
      code: 'password_pwned',
    };
  }
  if (isWeak) {
    return {
      error: 'Essa senha é muito fraca ou comum. Escolha uma senha mais forte com letras, números e símbolos.',
      code: 'password_weak',
    };
  }
  if (rawMsg.includes('same as') || rawMsg.includes('different from') || rawMsg.includes('previous')) {
    return {
      error: 'A nova senha não pode ser igual à senha anterior. Crie uma senha diferente.',
      code: 'password_same',
    };
  }
  if (rawMsg.includes('at least') || rawMsg.includes('minimum') || rawMsg.includes('characters')) {
    return {
      error: 'A senha deve ter pelo menos 8 caracteres.',
      code: 'password_too_short',
    };
  }
  return {
    error: 'Falha ao atualizar a senha. Tente novamente.',
    code: 'unknown',
  };
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      console.error('[update-password-admin] Missing env vars');
      return ok({ success: false, error: 'Servidor não configurado. Contate o suporte.', code: 'server_error' });
    }

    const body = await req.json().catch(() => ({}));
    const newPassword = body?.newPassword;
    // accessToken pode vir no body (quando chamado via invokePublic com anon key no header)
    // ou no header Authorization (quando chamado via supabase.functions.invoke com JWT do usuário)
    const bodyToken = body?.accessToken;
    const headerToken = (req.headers.get('authorization') || '').replace('Bearer ', '').trim();
    const token = bodyToken || headerToken;

    if (!token) {
      console.error('[update-password-admin] Missing token');
      return ok({ success: false, error: 'Sessão inválida. Faça login novamente.', code: 'unauthorized' });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verificar token do usuário
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData?.user) {
      console.error('[update-password-admin] Token verification failed');
      return ok({ success: false, error: 'Sessão expirada. Faça login novamente.', code: 'invalid_token' });
    }

    const userId = userData.user.id;
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: blocked, error: blockedError } = await userClient.rpc('is_account_blocked');
    if (blockedError) return ok({ success: false, error: 'Não foi possível validar a conta agora.', code: 'server_error' });
    if (blocked !== false) return ok({ success: false, error: 'Esta conta não pode alterar a senha.', code: 'forbidden' });
    if (typeof newPassword !== 'string' || newPassword.length < 8 || new TextEncoder().encode(newPassword).length > 72 ||
        !/[A-Z]/.test(newPassword) || !/\d/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
      return ok({ success: false, error: 'Use de 8 a 72 bytes, com letra maiúscula, número e caractere especial.', code: 'password_weak' });
    }

    console.log('[update-password-admin] Verified password update requested');

    // Atualizar senha via REST Admin API
    const updateRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceRoleKey}`,
        'apikey': serviceRoleKey,
      },
      body: JSON.stringify({ password: newPassword }),
    });

    if (!updateRes.ok) {
      const errBody = await updateRes.json().catch(() => ({}));
      console.error('[update-password-admin] Password update rejected', { status: updateRes.status });
      return ok({ success: false, ...friendlyPasswordError(errBody) });
    }

    console.log('[update-password-admin] Verified password update completed');

    // Limpar must_change_password
    const { error: profileUpdateError } = await supabase
      .from('profiles')
      .update({ must_change_password: false })
      .eq('id', userId);

    if (profileUpdateError) {
      console.error('[update-password-admin] Profile flag update unavailable');
    } else {
      console.log('[update-password-admin] Profile flag cleared');
    }

    // Somente uma atualização confirmada acima pode produzir este evento privado.
    // A prova nunca retorna ao navegador; falha de email não desfaz a senha salva.
    try {
      const deliveryToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
      const { data: event, error: eventError } = await supabase.from('password_change_notifications')
        .insert({ user_id: userId, token_hash: await sha256(deliveryToken) }).select('id').single();
      if (eventError || !event) throw new Error('Notification event unavailable');
      const { data: notification, error: notifyError } = await supabase.functions.invoke('notify-password-change', {
        body: { eventId: event.id, deliveryToken },
      });
      if (notifyError || notification?.ok !== true) {
        console.error('[update-password-admin] Password changed; notification unavailable');
      } else {
        console.log('[update-password-admin] Event notification completed');
      }
    } catch {
      console.error('[update-password-admin] Password changed; notification unavailable');
    }

    return ok({ success: true });

  } catch {
    console.error('[update-password-admin] Password update unavailable');
    return ok({ success: false, error: 'Erro inesperado. Tente novamente.', code: 'unexpected' });
  }
})