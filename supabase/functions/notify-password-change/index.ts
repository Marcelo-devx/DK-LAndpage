// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson } from '../_shared/store-auth.ts';
serve(async(req:Request)=>{
  if(req.method==='OPTIONS') return new Response(null,{status:200,headers:storeCors});
  if(req.method!=='POST') return storeJson({error:'Method not allowed'},405);
  try {
    const actor=await storeActor(req);
    if(!actor?.userId || !actor.email) return storeJson({error:'Acesso negado.'},401);
    // Destinatário e nome vêm da identidade validada, nunca do corpo da requisição.
    const admin=storeAdmin();
    const {data:profile,error}=await admin.from('profiles').select('first_name').eq('id',actor.userId).single();
    if(error) throw new Error('Profile query failed');
    const name=String(profile?.first_name||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
    const {error:sendError}=await admin.functions.invoke('send-email-via-resend',{body:{to:actor.email,subject:'Sua senha foi alterada com sucesso - CLUB DK',type:'password_changed',name}});
    if(sendError) throw new Error('Delivery failed');
    console.log('[notify-password-change] Own-account notification delivered');
    return storeJson({ok:true});
  } catch {
    console.error('[notify-password-change] Notification unavailable');
    return storeJson({error:'Notificação temporariamente indisponível.'},503);
  }
});
