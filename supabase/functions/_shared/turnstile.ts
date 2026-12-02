declare const Deno: { env: { get: (name: string) => string | undefined } };

export async function verifyTurnstile(token: unknown, action: string, functionName: string): Promise<void> {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY');
  if (!secret) {
    console.error(`[${functionName}] TURNSTILE_SECRET_KEY not configured`);
    throw new Error('Turnstile not configured');
  }
  if (typeof token !== 'string' || !token || token.length > 2048) {
    throw new Error('Captcha obrigatório');
  }
  let result: { success?: boolean; action?: string; 'error-codes'?: string[] };
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Siteverify unavailable');
    result = await response.json();
  } catch {
    console.error(`[${functionName}] Turnstile verification unavailable`);
    throw new Error('Captcha temporariamente indisponível');
  }
  if (result.success !== true || result.action !== action) {
    console.warn(`[${functionName}] Turnstile rejected`, { codes: result['error-codes'], action: result.action });
    throw new Error('Captcha inválido ou expirado');
  }
}
