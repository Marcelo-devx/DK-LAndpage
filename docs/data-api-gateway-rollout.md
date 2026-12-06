# Entrada protegida da Data API — migração em duas aplicações

## Estado desta etapa

- A loja usa `src/integrations/supabase/gateway-fetch.ts` no cliente central para encaminhar somente `/rest/v1/*` a `supabase.functions.invoke('data-api-gateway')`.
- Auth, Functions e serviços externos não passam pelo adaptador REST.
- O gateway conserva o JWT original e a chave anon ao consultar PostgREST. Não usa service_role para executar consultas do navegador; grants/RLS continuam decidindo o acesso.
- Service_role é usado apenas para ler a prova privada server-side. A prova nunca é devolvida ao navegador.
- Redis aplica bloqueio de 86400 segundos ao hash do ID de um usuário cuja sessão foi verificada, após uma tentativa explícita de alterar cargo ou a recusa específica do gatilho de cargos exclusivos do banco. Erros genéricos 42501 em pedidos, catálogo ou outras operações NÃO geram bloqueio automático. O TTL não é renovado por tentativas durante o bloqueio.
- Requisições de sessão bloqueada recebem 429 + Retry-After reconstruídos no adaptador. Falhas de dependências recebem 503; não há fallback ao REST direto.
- A verificação de JWT pode consultar Supabase Auth quando a assinatura não puder ser validada localmente. Uma resposta bloqueada não executa a operação REST solicitada.
- Chamadas anônimas de alteração de cargo são proibidas. **Não existe bloqueio anônimo por IP nesta etapa:** headers enviados pelo cliente não são identidade confiável. Não afirmar que uma origem anônima está bloqueada por 24h.
- O bloqueio abrange REST pelo gateway, não Auth, Storage, Realtime ou todos os endpoints Functions.
- A chave fica em `gateway_private.config`, com RLS, sem grants de clientes. `get_data_api_gateway_key()` é executável somente por service_role.
- `check_data_api_gateway()` foi preparado e testado em SQL, mas **não está registrado como db_pre_request** e `gateway_private.config.enforced` permanece false. Portanto chamadas diretas ainda são possíveis; não declarar proteção contra bypass concluída.
- Adaptados acessos REST com JWT de usuário em `_shared/store-auth.ts`, `change-password`, `update-password-admin` e `update-order-status`, via `_shared/data-api-gateway-access.ts`. Os fluxos de negócio não foram reescritos. Outros escritores precisam ser inventariados antes de ativar a restrição global.

## Contrato do gateway

Endpoint: `https://jrlozhhvwqfmjtkmvukf.supabase.co/functions/v1/data-api-gateway`.

Invocação pelo SDK: `supabase.functions.invoke('data-api-gateway', { body, headers: { Authorization: authorization }, signal })`.

Payload JSON:

```json
{
  "path": "/profiles?select=id&limit=1",
  "method": "GET",
  "headers": { "accept": "application/json" },
  "body": null
}
```

- `path`: parte depois de `/rest/v1`, incluindo query string. Aceita `/tabela` ou `/rpc/funcao`; apenas schema public.
- `method`: GET, HEAD, POST, PATCH, PUT ou DELETE.
- `body`: null para GET/HEAD, texto original para mutações.
- Authorization do envelope HTTP deve ser o JWT original do usuário, ou anon key para acesso público.
- Headers de apikey/Authorization/prova enviados dentro do payload não são aceitos como autoridade. São construídos no servidor.
- Limite do envelope: 5 MB; path: 32768 caracteres; cada valor de header: 8192 caracteres.
- Envelope de resposta HTTP 200: `{ "status": 200, "headers": { ... }, "body": "..." }`. O status interno também pode ser 400/401/403/429/503.
- O adaptador deve reconstruir Response com status/body/headers internos. HEAD, 204, 205 e 304 não têm corpo. Contagens, CSV e respostas single/maybeSingle devem permanecer compatíveis.
- Nunca encaminhar a chamada diretamente ao REST se a função falhar.

## Prompt para enviar ao DK - ADM

> Adapte este painel ao gateway REST já preparado no projeto Supabase compartilhado `jrlozhhvwqfmjtkmvukf`. A loja já usa `data-api-gateway`; NÃO sobrescreva essa função nem recrie/rotacione sua configuração privada.
>
> Primeiro leia o cliente Supabase deste painel e inventarie clientes alternativos, `.from()`, `.rpc()`, fetchs diretos a `/rest/v1/`, Auth, Storage, Realtime e integrações. Preserve as opções atuais de sessão e callback.
>
> Crie um adaptador de `global.fetch` no cliente central que intercepte somente URLs do projeto com path `/rest/v1/*`. Encaminhe por `supabase.functions.invoke('data-api-gateway')` usando o contrato abaixo. Todas as outras URLs continuam no fetch original. O fetch de Functions não deve recursar para o gateway.
>
> Payload: `{ path: pathname sem '/rest/v1' + search, method: request.method, headers: headers originais em objeto, body: null para GET/HEAD ou await request.text() para mutações }`. Passe o Authorization original no header da invocação; não substitua por service_role. Encaminhe AbortSignal conforme a versão do SDK. O retorno é `{status,headers,body}` dentro de HTTP 200; reconstrua Response com o status original e corpo nulo em HEAD/204/205/304. Não crie fallback para REST direto. Preserve tratamento de erros, contagens, paginação, CSV e respostas single/maybeSingle.
>
> Se a closure referenciar o próprio cliente, mantenha uma anotação SupabaseClient adequada para não perder os tipos/generics existentes.
>
> O gateway bloqueia sessões verificadas por 86400 segundos após tentativa explícita de alterar cargo ou recusa específica do gatilho de cargos exclusivos do banco. NÃO bloquear automaticamente erros genéricos 42501. Não trate isso como bloqueio anônimo por IP, nem como banimento geral em Auth/Functions. Não adicione headers de IP do navegador como identidade confiável. Não crie botões/fluxos para alterar profiles.role: cargos só podem mudar diretamente no banco.
>
> Preserve RLS, grants por coluna, proteção de contas bloqueadas, regras de estoque, pontos, pagamentos e integrações. Nunca ampliar grants para silenciar erros. A chave de prova não pode ir ao frontend, aos logs ou a arquivos de configuração públicos. Os segredos do Upstash ficam somente nas Edge Functions.
>
> Adapte também quaisquer clientes server-side com JWT de usuário que devam continuar acessando REST após a restrição: use o contrato de `_shared/data-api-gateway-access.ts`, que acrescenta a prova somente ao REST deste projeto, obtida por RPC server-side executável apenas por service_role. Não copiar a prova para o navegador. Não dar service_role às consultas dos usuários.
>
> Verifique tipos e build. Faça testes operacionais de login, clientes públicos, perfis, pedidos, filtros/contagens, ações da equipe, pagamentos, webhooks e integrações. Uma negativa de RLS não testa os fluxos positivos. Não provocar o bloqueio de uma conta real de equipe para testar; usar conta de teste autorizada e reconciliar o estado depois.
>
> NÃO ative a restrição global apenas porque o build passou. Antes: confirme implantação do gateway, conexão real Redis, migração da loja e do painel, inventário de integrações e ausência de dependência de abas antigas. Valide comportamento e limites do plano Redis em falha de quota. Confirme também identificação confiável da origem se o objetivo for bloquear chamadas ANÔNIMAS por 24h, ainda não atendido nesta etapa.
>
> A ativação posterior deve ser explícita e coordenada: ler os settings atuais de authenticator, garantir que não sobrescreve outro db_pre_request, configurar `pgrst.db_pre_request` para `public.check_data_api_gateway`, emitir reload config, verificar carregamento e só então ativar `gateway_private.config.enforced`. Esses comandos devem ser aplicados pelo recurso SQL disponível, não escrevendo migrations. Teste acesso direto recusado e acesso legítimo pelo gateway funcionando. Mantenha rollback documentado, ciente de que desativar enforced reabre o caminho direto. Informe exatamente o que foi ativado e o que não foi testado.

## Verificação e limites

- TypeScript do workspace passou; build de produção do frontend passou. A revisão final confirmou encaminhamento REST, status preservado, JWT original, TTL de 86400 segundos, chave server-side e ausência de identidade baseada em IP do cliente.
- Testes SQL na preparação conferem chave inacessível por clientes e filtro aceitando prova correta, recusando prova ausente/inválida e mantendo service_role. A ativação de teste foi revertida.
- Não foram realizados testes HTTP positivos de Redis, bloqueio real de 24h, login/checkout ou integrações. A ausência de erros nos logs consultados não comprova execução. Build de frontend não valida execução Deno, conexão Redis ou compatibilidade dos outros sistemas.
- A conta Upstash foi criada no Free Tier, com 500 mil comandos/mês na captura. Uma consulta REST autenticada normal usa pelo menos um comando Redis; bloqueios usam SET/TTL. Quota esgotada ou indisponibilidade devolvem 503, não abrem o acesso. Monitorar consumo antes da reabertura.
- Rejeitar chamadas diretas via PostgREST ainda consome recursos de atendimento e executa o filtro no banco. Isso não é WAF na borda nem proteção completa contra DDoS.
- A loja em manutenção não fecha os endpoints públicos.
