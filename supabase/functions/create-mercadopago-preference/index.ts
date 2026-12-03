// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeCors, storeJson } from '../_shared/store-auth.ts';

serve((req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: storeCors });
  return storeJson({
    success: false, code: 'legacy_payment_route_disabled',
    error: 'Rota de pagamento desativada. Utilize o checkout seguro da loja.',
  }, 410);
});
