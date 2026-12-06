import { useCallback, useEffect, useState, useRef } from 'react';
import { WifiOff, X, RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';

async function testSupabaseConnection(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const { error, status } = await supabase
      .from('app_settings')
      .select('key')
      .limit(1)
      .abortSignal(controller.signal);
    // Uma rejeição de permissão também confirma que o servidor foi alcançado.
    return !error || (status > 0 && status < 500);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

const NetworkErrorBanner = () => {
  const [show, setShow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const checkingRef = useRef(false);
  const lastCheckRef = useRef(0);

  const check = useCallback(async () => {
    if (!navigator.onLine) {
      setShow(true);
      setDismissed(false);
      return;
    }
    if (checkingRef.current || Date.now() - lastCheckRef.current < 10000) return;
    checkingRef.current = true;
    lastCheckRef.current = Date.now();

    try {
      const ok = await testSupabaseConnection();
      setShow(!ok);
      setDismissed(false);
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const initialDelay = setTimeout(() => { void check(); }, 3000);
    const handleOffline = () => {
      setShow(true);
      setDismissed(false);
    };
    const handleOnline = () => { void check(); };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      clearTimeout(initialDelay);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [check]);

  if (!show || dismissed) return null;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] w-[95vw] max-w-lg animate-in slide-in-from-bottom-4 duration-300">
      <div className="bg-slate-900 border border-red-500/30 rounded-2xl shadow-2xl p-4 text-white">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-red-500/20 rounded-lg shrink-0">
              <WifiOff className="h-4 w-4 text-red-400" />
            </div>
            <p className="text-sm font-black uppercase tracking-wide text-red-400">
              Problema de Conexão
            </p>
          </div>
          <button
            onClick={() => setDismissed(true)}
            className="text-slate-500 hover:text-white transition-colors shrink-0 mt-0.5"
            aria-label="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mensagem */}
        <p className="text-sm text-slate-300 leading-relaxed mb-3">
          Não foi possível <span className="text-white font-bold">conectar à loja</span>.
          Verifique sua conexão ou tente novamente em alguns instantes; o serviço também pode estar temporariamente indisponível.
        </p>

        {/* Soluções */}
        <div className="space-y-2 mb-4">
          <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">O que fazer:</p>

          <div className="flex items-start gap-2">
            <span className="text-sky-400 font-black text-xs shrink-0 mt-0.5">1.</span>
            <p className="text-xs text-slate-300">
              <span className="text-white font-bold">Desative o WiFi</span> e use os dados móveis (4G/5G) para acessar normalmente.
            </p>
          </div>

          <div className="flex items-start gap-2">
            <span className="text-sky-400 font-black text-xs shrink-0 mt-0.5">2.</span>
            <p className="text-xs text-slate-300">
              <span className="text-white font-bold">Reinicie o roteador</span> e tente novamente.
            </p>
          </div>

          <div className="flex items-start gap-2">
            <span className="text-sky-400 font-black text-xs shrink-0 mt-0.5">3.</span>
            <p className="text-xs text-slate-300">
              No celular: <span className="text-white font-bold">Configurações → WiFi → DNS Privado</span> → digite <span className="font-mono text-sky-400 font-bold">dns.google</span> e salve.
            </p>
          </div>
        </div>

        {/* Botão retry */}
        <button
          onClick={() => { setDismissed(false); check(); }}
          className="w-full flex items-center justify-center gap-2 bg-sky-500 hover:bg-sky-400 text-white font-black uppercase text-[11px] tracking-widest h-10 rounded-xl transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Testar Conexão Novamente
        </button>
      </div>
    </div>
  );
};

export default NetworkErrorBanner;
