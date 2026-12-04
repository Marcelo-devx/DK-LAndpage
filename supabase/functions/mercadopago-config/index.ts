// @ts-ignore
import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { storeCors, storeJson } from '../_shared/store-auth.ts';
import { mercadoPagoConfiguration } from '../_shared/mercadopago.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: storeCors });
  if (!['GET', 'POST'].includes(req.method)) return storeJson({ error: 'Method not allowed' }, 405);
  // Endpoint público: expõe somente disponibilidade e a Public Key, nunca credenciais privadas.
  const response = storeJson(await mercadoPagoConfiguration());
  response.headers.set('Cache-Control', 'no-store');
  return response;
});
