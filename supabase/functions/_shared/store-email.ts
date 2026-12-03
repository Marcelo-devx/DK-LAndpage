import { sha256, storeAdmin, sameSecret } from './store-auth.ts';
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export async function claimOrderEmail(req: Request, body: any) {
  if (typeof body.delivery_id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.delivery_id)) return null;
  const token=req.headers.get('x-delivery-token')||'';
  if(!/^[a-f0-9]{64}$/.test(token)) return null;
  const admin=storeAdmin();
  const {data:delivery,error}=await admin.from('store_email_deliveries').select('*').eq('id',body.delivery_id).maybeSingle();
  if(error) throw new Error('Delivery query failed');
  if(!delivery || !(await sameSecret(await sha256(token),delivery.token_hash))) return null;
  if(delivery.sent_at) return {delivery,claimed:false};
  // Resend conserva a chave de idempotência por 24h; depois exige conciliação manual.
  if(Date.now()-Date.parse(delivery.created_at)>23*60*60*1000) throw new Error('Delivery requires reconciliation');
  const {data:claimed,error:claimError}=await admin.from('store_email_deliveries').update({state:'processing'})
    .eq('id',delivery.id).in('state',['queued','failed']).select('id').maybeSingle();
  if(claimError) throw new Error('Delivery claim failed');
  return {delivery,claimed:!!claimed};
}
