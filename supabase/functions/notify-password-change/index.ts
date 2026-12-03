// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { sameSecret, sha256, storeAdmin, storeCors, storeJson } from '../_shared/store-auth.ts';

declare const Deno: { env: { get(name: string): string | undefined } };

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: storeCors });
  if (req.method !== 'POST') return storeJson({ error: 'Method not allowed' }, 405);

  // JWT de cliente, inclusive da equipe, não autoriza solicitar este aviso.
  const bearer = req.headers.get('Authorization')?.match(/^Bearer\s+([^\s]+)$/i)?.[1] || '';
  if (!await sameSecret(bearer, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '')) {
    return storeJson({ error: 'Acesso negado.' }, 401);
  }

  const body = await req.json().catch(() => null);
  if (typeof body?.eventId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.eventId) ||
      typeof body?.deliveryToken !== 'string' || !/^[a-f0-9]{64}$/.test(body.deliveryToken)) {
    return storeJson({ error: 'Evento de notificação inválido.' }, 400);
  }

  let claimed = false;
  try {
    const admin = storeAdmin();
    // UPDATE condicional serializa chamadas concorrentes: somente queued pode ser consumido.
    const { data: event, error: claimError } = await admin.from('password_change_notifications')
      .update({ state: 'processing' })
      .eq('id', body.eventId).eq('token_hash', await sha256(body.deliveryToken))
      .eq('state', 'queued').gt('expires_at', new Date().toISOString())
      .select('user_id').maybeSingle();
    if (claimError) throw new Error('Event claim failed');
    if (!event) return storeJson({ error: 'Evento indisponível ou já utilizado.' }, 409);
    claimed = true;

    // O destinatário vem da conta vinculada ao evento privado, nunca do corpo recebido.
    const { data: account, error: accountError } = await admin.auth.admin.getUserById(event.user_id);
    if (accountError || !account?.user?.email) throw new Error('Account unavailable');
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('first_name').eq('id', event.user_id).maybeSingle();
    if (profileError) throw new Error('Profile unavailable');

    const { data: sent, error: sendError } = await admin.functions.invoke('send-email-via-resend', {
      body: {
        to: account.user.email,
        subject: 'Sua senha foi alterada com sucesso - CLUB DK',
        type: 'password_changed',
        name: profile?.first_name || 'Usuário',
        passwordChangeEventId: body.eventId,
      },
    });
    if (sendError || sent?.success !== true) throw new Error('Delivery failed');

    const { error: finishError } = await admin.from('password_change_notifications')
      .update({ state: 'sent', sent_at: new Date().toISOString() })
      .eq('id', body.eventId).eq('state', 'processing');
    if (finishError) throw new Error('Delivery status unavailable');
    console.log('[notify-password-change] Event notification delivered');
    return storeJson({ ok: true });
  } catch {
    if (claimed) {
      // Não reabrir automaticamente uma entrega com resultado incerto: evita duplicação.
      try {
        await storeAdmin().from('password_change_notifications').update({ state: 'failed' })
          .eq('id', body.eventId).eq('state', 'processing');
      } catch {
        console.error('[notify-password-change] Event status unavailable');
      }
    }
    console.error('[notify-password-change] Event notification unavailable');
    return storeJson({ error: 'Notificação temporariamente indisponível.' }, 503);
  }
});
