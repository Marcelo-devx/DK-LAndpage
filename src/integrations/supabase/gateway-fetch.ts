export interface DataApiGatewayRequest {
  path: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}
export interface DataApiGatewayResponse {
  status: number;
  headers: Record<string, string>;
  body: string | null;
}

type InvokeGateway = (
  payload: DataApiGatewayRequest,
  authorization: string,
  signal: AbortSignal,
) => Promise<{ data: unknown; error: unknown }>;

export function createDataApiGatewayFetch(projectUrl: string, invokeGateway: InvokeGateway): typeof fetch {
  const projectOrigin = new URL(projectUrl).origin;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== projectOrigin || !url.pathname.startsWith('/rest/v1/')) {
      return fetch(request);
    }
    request.signal.throwIfAborted();
    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => { headers[name] = value; });
    const payload: DataApiGatewayRequest = {
      path: url.pathname.slice('/rest/v1'.length) + url.search,
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? null : await request.text(),
    };
    const { data, error } = await invokeGateway(payload, request.headers.get('authorization') || '', request.signal);
    request.signal.throwIfAborted();
    if (error) throw error;
    if (!data || typeof data !== 'object') throw new Error('Resposta inválida da entrada protegida.');
    const result = data as DataApiGatewayResponse;
    if (!Number.isInteger(result.status) || result.status < 200 || result.status > 599 ||
        (result.body !== null && typeof result.body !== 'string') ||
        !result.headers || typeof result.headers !== 'object' || Array.isArray(result.headers) ||
        Object.values(result.headers).some(value => typeof value !== 'string')) {
      throw new Error('Resposta inválida da entrada protegida.');
    }
    const responseBody = request.method === 'HEAD' || [204, 205, 304].includes(result.status) ? null : result.body;
    return new Response(responseBody, { status: result.status, headers: result.headers });
  };
}
