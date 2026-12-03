// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson } from '../_shared/store-auth.ts';
serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null,{status:200,headers:storeCors});
  if (req.method !== 'POST') return storeJson({error:'Method not allowed'},405);
  try {
    const actor=await storeActor(req,true);
    if (!actor || actor.kind==='customer') return storeJson({error:'Acesso negado.'},403);
    const body=await req.json();
    if (typeof body.event_type!=='string' || !body.event_type || body.event_type.length>100 || typeof body.status!=='string' || !body.status || body.status.length>50) return storeJson({error:'Evento inválido.'},400);
    // Este endpoint não pode fabricar marcadores internos usados para deduplicação.
    if (/^(mercadopago_|email_)/.test(body.event_type)) return storeJson({error:'Evento reservado ao processamento interno.'},403);
    const payload=body.payload ?? null;
    if (JSON.stringify(payload).length>16384 || (body.details != null && (typeof body.details!=='string' || body.details.length>2000))) return storeJson({error:'Payload inválido.'},400);
    const {error}=await storeAdmin().from('integration_logs').insert({event_type:body.event_type,status:body.status,details:body.details??null,payload,response_code:body.response_code??null});
    if(error) throw new Error('Log write failed');
    console.log('[log-integration] Authorized event recorded');
    return storeJson({success:true});
  } catch {
    console.error('[log-integration] Event could not be recorded');
    return storeJson({error:'Registro temporariamente indisponível.'},503);
  }
});
