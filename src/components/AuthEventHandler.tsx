import { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';

/**
 * AuthEventHandler - Gerencia eventos específicos de autenticação
 *
 * Mantemos este componente apenas para tratar PASSWORD_RECOVERY. Evitamos logs
 * e ignoramos eventos como INITIAL_SESSION/TOKEN_REFRESHED para não poluir
 * e nem provocar efeitos colaterais desnecessários ao reconectar a sessão.
 */
const AuthEventHandler = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      // O callback de recuperação valida o retorno antes de abrir a tela de senha.
      if (event === 'PASSWORD_RECOVERY' && pathname !== '/reset-password') {
        try {
          navigate('/update-password');
        } catch (error) {
          console.error('[AuthEventHandler] Error handling PASSWORD_RECOVERY:', error);
        }
      }
    });

    const subscription = data?.subscription;
    return () => {
      if (subscription && typeof subscription.unsubscribe === 'function') {
        try { subscription.unsubscribe(); } catch (e) { /* ignore */ }
      }
    };
  }, [navigate, pathname]);

  // Redireciona para a tela de completar cadastro quando o carrinho detecta
  // que o cliente logado ainda não preencheu telefone/endereço.
  useEffect(() => {
    const handleProfileIncomplete = () => {
      navigate('/complete-profile');
    };
    window.addEventListener('profileIncomplete', handleProfileIncomplete);
    return () => window.removeEventListener('profileIncomplete', handleProfileIncomplete);
  }, [navigate]);

  return null;
};

export default AuthEventHandler;