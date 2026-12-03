// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeAdmin, storeActor, storeCors, storeJson } from '../_shared/store-auth.ts';
serve(async(req:Request)=>{
  if(req.method==='OPTIONS') return new Response(null,{status:200,headers:storeCors});
  if(req.method==='GET') return storeJson({status:'ok',function:'dispatch-webhook'});
  if(req.method!=='POST') return storeJson({error:'Method not allowed'},405);
  try {
    const actor=await storeActor(req,true);
    if(!actor || actor.kind==='customer') return storeJson({error:'Acesso negado.'},403);
    const body=await req.json();
    if(typeof body.url!=='string' || body.url.length>2048 || JSON.stringify(body.payload??{}).length>65536) return storeJson({error:'Requisição inválida.'},400);
    const target=new URL(body.url);
    if(target.protocol!=='https:' || target.username || target.password || target.hash || (target.port && target.port!=='443')) return storeJson({error:'Destino não permitido.'},400);
    const {data:configs,error}=await storeAdmin().from('webhook_configs').select('target_url,api_key_header_name,api_key_value,additional_headers').eq('is_active',true).eq('target_url',body.url);
    if(error) throw new Error('Configuration query failed');
    const config=configs?.[0];
    if(!config) return storeJson({error:'Destino não cadastrado.'},403);
    const headers:Record<string,string>={'Content-Type':'application/json'};
    if(config.additional_headers) Object.assign(headers,typeof config.additional_headers==='string'?JSON.parse(config.additional_headers):config.additional_headers);
    if(config.api_key_header_name && config.api_key_value) headers[config.api_key_header_name]=config.api_key_value;
    const response=await fetch(target.href,{method:'POST',headers,body:JSON.stringify(body.payload??{}),redirect:'error',signal:AbortSignal.timeout(15000)});
    await response.body?.cancel();
    console.log('[dispatch-webhook] Authorized configured dispatch completed',{status:response.status});
    return storeJson({success:response.ok,status:response.status});
  } catch {
    console.error('[dispatch-webhook] Configured dispatch failed');
    return storeJson({error:'Não foi possível despachar o evento.'},502);
  }
});
