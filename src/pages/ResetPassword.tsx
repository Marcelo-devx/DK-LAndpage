import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';

const ResetPassword = () => {
  const navigate = useNavigate();
  const [error, setError] = useState(false);
  const [callback] = useState(() => ({
    query: new URLSearchParams(window.location.search),
    hash: new URLSearchParams(window.location.hash.slice(1)),
  }));
  const verification = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let mounted = true;
    // Retirar credenciais da barra e do histórico antes de processar o retorno.
    window.history.replaceState(window.history.state, '', '/reset-password');
    if (!verification.current) {
      verification.current = (async () => {
        if (callback.query.has('error') || callback.hash.has('error')) throw new Error('Invalid recovery');
        const code = callback.query.get('code');
        const accessToken = callback.hash.get('access_token');
        const refreshToken = callback.hash.get('refresh_token');
        if (code) {
          const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeError || !data.session) throw new Error('Invalid recovery');
        } else if (callback.hash.get('type') === 'recovery' && accessToken && refreshToken) {
          const { data, error: sessionError } = await supabase.auth.setSession({
            access_token: accessToken, refresh_token: refreshToken,
          });
          if (sessionError || !data.session) throw new Error('Invalid recovery');
        } else {
          throw new Error('Missing recovery');
        }
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) throw new Error('Invalid recovery');
      })();
    }
    verification.current.then(() => {
      if (mounted) navigate('/update-password', { replace: true, state: { recovery: true } });
    }).catch(() => {
      if (mounted) setError(true);
    });
    return () => { mounted = false; };
  }, [callback, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-md bg-slate-900 border-white/10 rounded-3xl text-center text-white">
        <CardHeader>
          {error ? <ShieldAlert className="mx-auto h-10 w-10 text-amber-400" /> : <Loader2 className="mx-auto h-10 w-10 animate-spin text-sky-400" />}
          <CardTitle>{error ? 'Link inválido ou expirado' : 'Validando sua recuperação'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-slate-400">
            {error ? 'Este link pode ter expirado ou já ter sido utilizado. Solicite um novo link para continuar.' : 'Aguarde enquanto confirmamos o acesso ao seu e-mail.'}
          </p>
          {error && <Button asChild className="w-full bg-sky-500 hover:bg-sky-400"><Link to="/login?view=forgot_password">Solicitar novo link</Link></Button>}
        </CardContent>
      </Card>
    </div>
  );
};

export default ResetPassword;
