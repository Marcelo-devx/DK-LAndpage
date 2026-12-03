# Mercado Pago — cartão na loja

## Estado e escopo

Cartão permanece bloqueado até haver as quatro configurações válidas abaixo e `MERCADOPAGO_CARD_ENABLED=true`. O endpoint público `mercadopago-config` devolve apenas disponibilidade e Public Key. A prontidão verifica presença/formato da configuração, não comprova que a credencial está válida ou que o webhook está cadastrado; estes itens exigem validação com o provedor.

Pix/WhatsApp, n8n e as regras existentes de estoque/pontos não foram alterados. Esta preparação usa a API de pagamentos (`/v1/payments`) do fluxo existente, não Checkout Pro nem Orders API.

## Configurar depois, sem enviar credenciais no chat

Supabase → Edge Functions → Secrets:

| Nome | Valor/origem |
| --- | --- |
| `MERCADOPAGO_ACCESS_TOKEN` | Access Token **novo**, privado, da aplicação Mercado Pago. Revogar a credencial comprometida; nunca usar `VITE_*` ou `app_settings`. |
| `MERCADOPAGO_PUBLIC_KEY` | Public Key correspondente à aplicação/ambiente do Access Token. É pública e será enviada ao SDK do navegador. |
| `MERCADOPAGO_WEBHOOK_SECRET` | Assinatura secreta gerada na configuração de Webhooks da aplicação Mercado Pago. Não é o Access Token. |
| `MERCADOPAGO_COLLECTOR_ID` | ID numérico do usuário/vendedor da conta que deve receber os pagamentos (campo `id` de `/users/me` no Mercado Pago). Não é Application ID nem Client ID. Conferido no servidor antes da cobrança e na conciliação. |
| `MERCADOPAGO_CARD_ENABLED` | Manter `false` (ou ausente) durante preparação. `true` é a liberação explícita. |

O campo antigo de Public Key no admin foi substituído por instruções/status somente leitura. Configurações privadas MP e conteúdo com formato de Access Token no antigo campo público são bloqueados por políticas restritivas no `app_settings`, inclusive para usuários administradores. Isso não revoga uma credencial que já tenha vazado, nem impede acesso de quem controla Supabase/service role.

## Webhook obrigatório

Na aplicação Mercado Pago → Webhooks, cadastrar notificações de **Pagamentos**, no ambiente correspondente às credenciais:

`https://jrlozhhvwqfmjtkmvukf.supabase.co/functions/v1/mercadopago-webhook`

Copiar a assinatura secreta para `MERCADOPAGO_WEBHOOK_SECRET`. O servidor verifica HMAC, timestamp, request ID e consistência do ID, e consulta o pagamento no provedor antes de liquidar. Não aceitar sucesso por URL de retorno, body do comprador ou status do SDK. A consulta autorizada do pedido também pode conferir o pagamento pelo botão “Atualizar status” na confirmação.

## Operações permitidas no servidor

A única comunicação privada MP fica no helper `supabase/functions/_shared/mercadopago.ts`:

- `POST /v1/payments`: criar cobrança, com captura e idempotência; somente com cartão habilitado.
- `GET /v1/payments/{id}`: consultar pagamento.
- `GET /users/me`: conferir o vendedor.
- `GET /v1/payment_methods`: confirmar que a modalidade é cartão de crédito ativo.

Qualquer outro caminho/método é rejeitado antes de acessar a API. Headers de credencial não podem ser sobrescritos pelo chamador, URLs não são configuráveis pelo cliente e redirecionamentos HTTP são rejeitados. O processador monta um payload próprio a partir do pedido e de campos permitidos, e rejeita campos de operação/status arbitrários.

**Não há operação de reembolso nem cancelamento enviada ao Mercado Pago, inclusive para administradores ou integrações.** `create-mp-preference` e `create-mercadopago-preference` permanecem como endpoints permanentemente bloqueados (410), sem código de criação de preferências.

Receber `cancelled`, `refunded` ou contestação do provedor não significa solicitar cancelamento/reembolso. Cancelamento/expiração local do pedido continua sendo uma operação local: não envia estorno ao Mercado Pago.

## Outras proteções

- JWT validado ou prova expiráveis de acesso ao pedido de convidado; equipe não pode cobrar/consultar pedido de cliente só por conhecer o ID.
- Total, email do comprador e referência vêm do banco; CPF/CNPJ e campos do cartão são validados. Só o token do SDK é recebido, não PAN/CVV.
- Tentativas privadas, chave idempotente persistida e liquidação atômica/única.
- Limite atômico de cinco tentativas por pedido e dez novas tentativas por cliente em quinze minutos.
- Resultado incerto bloqueia nova tentativa com outros dados; requer conferência. Recarregar não ignora a tentativa anterior. Nunca gerar uma segunda cobrança para resolver timeout.
- Conferir pedido, tentativa, valor, moeda BRL, captura, vendedor e ausência de reembolso antes de liquidar.
- Não registrar Access Token, token de cartão ou dados completos do pagador nos logs MP.

## Validação antes de produção

1. Revogar a credencial suspeita, revisar aplicações OAuth autorizadas, membros da conta e histórico dos reembolsos; ativar 2FA no Mercado Pago e proteger o acesso ao Supabase.
2. Usar credenciais, conta e cartões de teste **do mesmo ambiente**, configurar webhook de teste e habilitar `MERCADOPAGO_CARD_ENABLED=true` apenas para a validação controlada. A flag não é restrita a administradores: no ambiente ativo, libera o checkout para todos. Não habilitar testes em uma loja pública sem controle de acesso adequado.
3. Autorizar e realizar testes de aprovação, recusa, análise, recarga/timeout, clique duplicado, webhook repetido, pedido de outro usuário, valores adulterados e destinatário divergente. Não testar reembolso/cancelamento como operação da loja; verificar que estes caminhos são rejeitados sem enviar requisições reais.
4. Conferir a liquidação e os efeitos existentes no pedido/estoque/pontos. Um pagamento aprovado para pedido já expirado/cancelado ou divergente exige conciliação manual; não reativar automaticamente nem reembolsar automaticamente.
5. Desabilitar durante troca de ambiente, configurar credenciais e webhook de produção correspondentes e somente então liberar explicitamente. O checkout atualiza a configuração periodicamente; o servidor sempre revalida a flag antes de criar pagamento.

## Limites importantes

Não existe garantia de “risco zero”. Quem roubar o Access Token, controlar a conta Mercado Pago ou administrar código/secrets do Supabase pode agir fora destas rotas. Esta lista de permissões é uma barreira da aplicação, **não** uma restrição imposta ao token pelo Mercado Pago. Chargebacks, estornos determinados pelo banco/provedor e direitos legais do consumidor não são eliminados. A origem do ataque precisa ser confirmada pelos registros do Mercado Pago; não foi investigada nesta preparação.

Não foram realizados pagamentos, pedidos ou reembolsos reais durante esta implementação. Sem as credenciais e testes controlados, não se pode afirmar que o fluxo está homologado em produção.
