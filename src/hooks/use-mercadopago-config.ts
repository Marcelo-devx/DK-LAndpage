import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export function useMercadoPagoConfig() {
  const query = useQuery({
    queryKey: ['mercadopago-config'],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke('mercadopago-config', { method: 'GET' });
      if (error) throw error;
      const publicKey = typeof data?.public_key === 'string' && /^(APP_USR|TEST)-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(data.public_key) ? data.public_key : null;
      return { enabled: data?.enabled === true && !!publicKey, publicKey };
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  return { enabled: !query.isError && query.data?.enabled === true, publicKey: query.data?.publicKey ?? null };
}
