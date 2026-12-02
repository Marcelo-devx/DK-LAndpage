import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    const timeout = window.setTimeout(() => fail(), 20000);
    const fail = () => {
      window.clearTimeout(timeout);
      script.remove();
      scriptPromise = null;
      reject(new Error('Não foi possível carregar a verificação de segurança.'));
    };
    script.onerror = fail;
    script.onload = () => {
      window.clearTimeout(timeout);
      if (window.turnstile) resolve(window.turnstile);
      else fail();
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export default function TurnstileCaptcha({ action, onToken }: {
  action: string;
  onToken: (token: string | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | undefined;
    let api: TurnstileApi | undefined;
    onToken(null);
    setError(false);
    loadTurnstile().then((loaded) => {
      if (cancelled || !container.current) return;
      api = loaded;
      widgetId = loaded.render(container.current, {
        sitekey: '0x4AAAAAAGc-C9ZB-iF4IvFW',
        action,
        theme: 'light',
        size: container.current.clientWidth < 300 ? 'compact' : 'flexible',
        language: 'pt-br',
        callback: (token: string) => {
          if (!cancelled) { setError(false); onToken(token); }
        },
        'expired-callback': () => { if (!cancelled) onToken(null); },
        'error-callback': () => {
          if (!cancelled) { onToken(null); setError(true); }
        },
        'timeout-callback': () => {
          if (!cancelled) { onToken(null); setError(true); }
        },
      });
    }).catch(() => {
      if (!cancelled) { onToken(null); setError(true); }
    });
    return () => {
      cancelled = true;
      if (widgetId !== undefined) api?.remove(widgetId);
      onToken(null);
    };
  }, [action, attempt, onToken]);

  return (
    <div className="space-y-2" aria-label="Verificação de segurança">
      <div ref={container} className="min-h-[65px] w-full" />
      {error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800" role="alert">
          <p>Não foi possível verificar sua segurança. Confira a conexão ou os bloqueadores do navegador.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setAttempt((value) => value + 1)}>
            Tentar novamente
          </Button>
        </div>
      )}
    </div>
  );
}
