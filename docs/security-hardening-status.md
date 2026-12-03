# Correções de segurança — estado da retomada

> Atualização após autorização: consulte [Mitigações aplicadas](security-mitigation-rollout.md). O documento abaixo registra as etapas anteriores; os estados antigos de estoque, bônus, resposta pública e notificação de senha foram parcialmente substituídos pelas correções descritas nesse repasse. CAPTCHA/idempotência de checkout e validação externa continuam pendentes.

## Limites preservados

- `trigger-integration` (A5) não foi modificado.
- O Pix e as regras existentes de frete, estoque, descontos, pontos e notificações n8n não foram substituídos por um novo fluxo.
- Novas cobranças Mercado Pago continuam bloqueadas no checkout e em `CARD_PAYMENTS_ENABLED` no servidor. Configurar credenciais, por si só, não ativa o cartão.
- Não foram criados pedidos, cobranças, usuários, uploads ou mensagens para teste; não foram executadas alterações de estoque.

## Implementado

- `get-order-public`: consulta somente por proprietário autenticado não bloqueado, equipe autorizada, integração validada ou prova de acesso de convidado vinculada ao pedido. Resposta sem email, CPF/CNPJ ou telefone.
- `get-order-details`: exige JWT de equipe não bloqueada, credencial interna válida ou segredo de integração configurado. Não aceita mais qualquer bearer/apikey.
- `log-integration`: exige autorização; não aceita eventos internos `mercadopago_*`/`email_*`. Não registra o corpo recebido em console.
- `dispatch-webhook`: exige autorização e URL HTTPS exatamente cadastrada/ativa, usa headers do cadastro e não segue redirects nem retorna o corpo do destino.
- Confirmação de pedido: parâmetros de URL não aprovam pagamento e não chamam `finalize_order_payment`. A atualização consulta o estado do servidor.
- `EmailConfirm`: o parâmetro `confirmation_url` só pode apontar para `/auth/v1/verify` do projeto Supabase. Retorno para a rota implementada `/auth/confirm` da origem atual.
- `notify-password-change`: destinatário derivado do JWT verificado, nome escapado, sem destinatários arbitrários nem logs de email.
- `send-auth-hook`: endpoint inativo protegido sem fallback. Sem segredo/provider configurado, retorna 503/auth_hook_disabled antes de ler o payload ou enviar email. Com configuração, exige assinatura Standard Webhooks no corpo bruto, incluindo verificação temporal da biblioteca. Não aceita JWT/chave pública como substituto de assinatura.
- Links do hook: `/auth/v1/verify` sempre usa SUPABASE_URL de servidor; redirect_to explícito assinado é codificado e validado como URL HTTP(S) sem credenciais, com recuperação em `/reset-password`. Links e OTP são escapados para HTML, sem logs de email, tokens ou URLs. Mudança segura de email mantém token_hash_new para email atual/token_hash para novo email, verifica entrega e usa chaves Resend idempotentes por webhook/destinatário. Ações desconhecidas não enviam códigos fictícios.
- CPF/CNPJ: `CompleteProfilePage` não consulta mais existência de documentos durante digitação nem antes do salvamento. Verifica somente formato local; usa a identidade da sessão para salvar. Falhas de salvamento têm mensagem genérica e não são registradas com dados pessoais.
- `validate_profile_document_on_save`: guard no banco com lock transacional por documento normalizado, conferindo exclusividade de perfis completos na conclusão/alteração. Perfis importados incompletos continuam não bloqueando cadastro; duplicatas históricas inalteradas não são removidas nem reescritas. Não foi criado índice único que exigisse deduplicar dados existentes. Concorrência sob READ COMMITTED é serializada pelo lock; não houve teste de duas gravações reais.
- `check_cpf_exists`: consulta reservada a service_role/admin/gerentes não bloqueados; clientes comuns não recebem mais resultado de existência. As regras de exclusão de perfis incompletos foram mantidas para os chamadores administrativos.
- Emails de pedidos: capacidade privada limitada a uma entrega/pedido/evento; claim atômico e chave Resend idempotente persistente. Campos HTML dinâmicos escapados. Marcação de sucesso apenas após envio. Logs não contêm email/nome/token. A fila não depende de `integration_logs` como autoridade.
- Checkout SQL: removidas referências a `coupons.expires_at`, `code`, `times_used` e `max_uses`, ausentes no contrato atual. Cupons por nome devem estar atribuídos à conta; validade usa `user_coupons.expires_at`. Locks preservam uso único concorrente.
- `redeem_coupon`: exige cupom ativo, não administrativo, estoque/pontos suficientes e limite por cliente.
- `finalize_order_payment`: verifica papel efetivo, nega chamada anônima e bloqueia a linha do pedido antes de atualizar status/pontos. Repetição em `Finalizada` não concede pontos novamente; regras históricas e chamadas legítimas de servidor/admin foram mantidas.
- Mercado Pago: processamento transparente preparado com acesso vinculado ao pedido, total exclusivamente do banco, limite de parcelas, payload de cartão limitado, chave idempotente persistente e uma tentativa ativa por pedido. Tokens de cartão e documentos não são armazenados nas tabelas de tentativas nem nos logs adicionados.
- Webhook Mercado Pago: assinatura HMAC `x-signature`/`x-request-id`/`data.id`, tolerância temporal de 5 minutos, consulta do pagamento na API e conferência de ID, vendedor via `/users/me`, moeda BRL, cartão de crédito, captura, valor e referência. Um pagamento aprovado é vinculado uma única vez em transação com a finalização. Pedidos cancelados/divergentes exigem conciliação, sem reativação automática ou alteração indevida de estoque.
- Análise de cartão não é exibida como aprovação. Uma recusa verificada libera somente a tentativa, não modifica estoque/pontos/status do pedido.

## Alterações aplicadas diretamente no Supabase

Tabelas novas: `store_order_access`, `store_email_deliveries`, `store_mp_attempts`, `store_mp_payments`. Todas com RLS habilitada, sem grants para anon/authenticated e CRUD para service_role.

RPCs novos: `begin_store_mp_attempt` e `settle_store_mp_payment`, executáveis somente pelo servidor; `retry_store_order_email`, verificando service_role ou admin/gerente_geral não bloqueado. Não foram escritos arquivos de migração manual.

### Convidados e compatibilidade externa

- `create_guest_order` mantém os parâmetros e os campos de resultado existentes e acrescenta `access_token` (prova aleatória de 256 bits, hash privado, validade de sete dias).
- Clientes de `create_order` que criem pedidos sem conta podem gerar uma prova aleatória de 32 bytes em hexadecimal e passá-la em `shipping_address_input._order_access_token`. O servidor retira esse campo **antes da inserção e dos triggers**, armazena apenas seu hash e mantém os campos de retorno existentes.
- O cliente deve transportar a prova no fragmento `#access_token=...` do link de confirmação, não em query strings ou logs. A página guarda a prova em sessionStorage e remove o fragmento. O endpoint também aceita prova no corpo POST ou header `x-order-access-token`.
- Recuperação de pedidos antigos: implementados `issue_store_order_access(bigint,text)` e `issue-order-access`, reservados a service_role, integração validada ou adm/gerente_geral/gerente não bloqueados. O operador deve verificar a identidade usando o canal cadastrado e registrar uma referência opaca do atendimento, nunca somente o número do pedido.
- O POST de `issue-order-access` recebe `{order_id, verification_reference}` e devolve `{success, confirmation_path, expires_at}`. `confirmation_path` é relativo e contém a prova no fragmento; o cliente autorizado constrói a URL com a origem confiável do aplicativo. Nenhum token é registrado em console ou audit payload; só hash da referência de atendimento.
- A confirmação de pedido inclui um painel de recuperação visível somente à equipe autorizada, com confirmação de verificação e campo de referência. Clientes sem prova recebem orientação para pedir um novo link à loja, sem acesso automático por ID/email/CPF.
- `store_order_access` agora tem chave composta `(order_id,token_hash)`: até cinco provas ativas por pedido, com validade de sete dias. Emissão não invalida links anteriores ainda válidos, nem altera pedidos/estoque. Nenhum link foi emitido em testes.
- Inventário local: não há outros chamadores frontend de `check_cpf_exists`, `send-order-email` ou `create_guest_order`; confirmação é o chamador de resumo público. Os emissores SQL de provas não dependem de conflito apenas em order_id. Foram encontrados somente `notify_order_email` e `retry_store_order_email` como chamadores SQL de send-order-email.
- `send-order-email` não aceita mais `{order_id,event_type}` sem prova privada. O trigger SQL foi ajustado; qualquer chamador externo que disparasse emails diretamente precisa usar a fila autorizada. Workflows externos n8n/outros aplicativos não estão disponíveis para inspeção nesta conversa e não foram testados.
- Entregas falhadas/sem resposta podem ser reenfileiradas pelo RPC autorizado `retry_store_order_email`, com a mesma chave idempotente dentro de 23 horas. Entregas presas em `processing` ou fora da janela exigem conciliação manual; não há scheduler novo de retries.

## Limites de verificação e pré-requisitos de futuras ativações

- O usuário mostrou Authentication → Auth Hooks sem nenhum hook configurado. O inventário de código confirmou cadastro e recuperação chamando `send-email-via-resend` diretamente por `generate-token`/`forgot-password`; não chamam `send-auth-hook`. Portanto não é necessário gerar SEND_EMAIL_HOOK_SECRET nem criar um hook para manter o fluxo atual. A orientação anterior para configurar um hook deixou de ser um bloqueio desta correção.
- A pendência de assinatura/links foi resolvida: hook inativo fechado por padrão. A versão publicada foi confirmada por POST com corpo vazio retornando 503 e código auth_hook_disabled, sem destinatários/envios. Nenhuma configuração externa é necessária para fechar o endpoint atual.
- As nove funções da etapa anterior tiveram publicação gerenciada reportada como concluída. Novas sondas confirmaram respostas das sete funções testadas conforme o contrato atualizado, substituindo os resultados antigos de runtime divergente registrados abaixo como histórico.
- Inventário dos chamadores do repositório/SQL concluído. Workflows n8n/outros aplicativos não estão disponíveis para inspeção; não houve teste ponta a ponta externo. Chamadores externos precisam usar os contratos documentados, sem receber uma declaração de compatibilidade que não foi testada.
- Envio real pelo novo trigger, duas gravações concorrentes de CPF e emissão/uso de prova com pedidos reais não foram executados para respeitar a restrição de não alterar dados de clientes em testes.
- Cartão permanece bloqueado. Sua ativação futura exige credenciais Mercado Pago, chave pública, configuração de webhook assinado, autorização explícita e testes controlados de conciliação/idempotência, incluindo pagamento tardio em pedido cancelado. Não foram implementados reembolso automático, débito, IPN legado/merchant_order nem alterações no A5.

### Hook opcional — não ativar para corrigir o fluxo atual

O Resend e sua RESEND_API_KEY existente continuam sendo usados pelo fluxo direto. Nenhum Auth Hook foi criado/ativado e nenhuma credencial foi alterada.

Somente se houver uma decisão futura de migrar para Supabase Send Email Hook será necessário gerar o segredo no Auth Hooks e salvar SEND_EMAIL_HOOK_SECRET em Edge Functions, usando o mesmo valor. Antes dessa ativação, testar assinatura válida/inválida e entregas com o provedor em ambiente autorizado. Isso não é uma ação exigida do usuário para concluir a proteção atual.

## Verificação realizada

### Rechecagem após publicação

- TypeScript do workspace passou após a correção do hook.
- get-order-public: GET com ID 0 retornou 400/Pedido inválido, conforme o novo contrato.
- issue-order-access, get-order-details, send-order-email, dispatch-webhook e log-integration: POST anônimo com corpo vazio retornou 403/Acesso negado.
- process-mercadopago-payment: POST vazio retornou 503/card_payment_maintenance, sem dados de pedido/cartão/pagador e antes de processamento de cobrança.
- send-auth-hook: POST vazio retornou 503/auth_hook_disabled da nova versão publicada, sem destinatário e sem envio. A configuração de Auth Hooks vazia e os chamadores diretos de Resend foram conferidos; nenhum hook foi ativado.
- Nenhum teste de assinatura válida/entrega real do hook foi executado: ele está inativo, sem configuração de assinatura, e ativá-lo não faz parte desta correção. Validação positiva de integrações externas/negócio continua não verificada, conforme os limites acima.

### Histórico de verificações anteriores

- TypeScript do workspace passou sem erros.
- Verificadas colunas dos contratos usados, RLS/grants das quatro tabelas privadas e grants dos RPCs de pagamentos.
- Testada negação da finalização sob papel anônimo com ID nulo, sem alteração de pedidos.
- Testada negação de check_cpf_exists/issue_store_order_access sob authenticated sem identidade e entradas nulas; grants anon negados e sigilo/RLS de provas confirmados. Guard de documento instalado e habilitado. Nenhuma gravação de perfil foi feita.
- Verificado por diff que `trigger-integration` não tem alterações.
- Sondas HTTP sem dados de clientes: get-order-public com ID 0 retornou 404 de versão antiga (local atual retornaria 400); issue-order-access com corpo vazio retornou 404/função não publicada; send-auth-hook com corpo vazio retornou 400/invalid payload, confirmando que ainda não está no handler fail-closed por assinatura; health de cartão retornou 200 da versão antiga.
- POST vazio ao processador de cartão retornou 503/card_payment_maintenance, confirmando bloqueio de novas cobranças sem fornecer pedido, cartão, pagador ou chamar processamento real.
- Nenhum teste de aprovação, cobrança, envio ou estoque foi executado; nenhum link de acesso foi emitido. Ausência de erros em logs filtrados não comprova implantação ou funcionamento ponta a ponta.
- TypeScript e novo build de produção passaram após as alterações de CPF/recuperação de links. Avisos não bloqueantes: base Browserslist antiga e importação estática/dinâmica do mesmo cliente Supabase. O build Vite não comprova publicação/execução das Edge Functions Deno.

## Correções da revisão residual — 03/12/2026

### Banco conectado: aplicação e metadados confirmados

- `check_cpf_available(text,uuid)` também exige equipe autorizada não bloqueada ou acesso interno confiável, antes de consultar documentos. Parâmetros, resultado e regras de documentos foram mantidos; a loja não chama esse RPC.
- `get_order_details_with_profile`, `get_all_user_coupons_admin` e `get_all_loyalty_history_admin` recusam contas bloqueadas antes das consultas. Grants, papéis permitidos e respostas não foram substituídos. Corrigida referência ambígua preexistente a `id` no guard de cupons.
- `search_profiles_paginated`, `search_profiles_count`, `get_cron_jobs_status` e `get_cron_recent_runs` exigem conta não bloqueada no ramo de equipe; acesso service_role preservado.
- `signup_request_limits` e `claim_signup_request(text)`: cooldown atômico de 60 segundos antes da consulta de existência de email, para contas novas e existentes. Tabela contém somente hash de email e horário; RLS ativa, sem acesso de PUBLIC/anon/authenticated, CRUD service_role. RPC executável somente por service_role. Não foi ativada rotina de limpeza nem inserida solicitação de teste.
- Testes negativos de quatro RPCs de leitura passaram sob authenticated sem identidade, com entradas nulas e sem retornar dados pessoais. Isso não equivale a teste com sessão administrativa bloqueada ou a validação positiva da equipe.

### Código local alterado: execução publicada e fluxos reais não reconfirmados

- `generate-token`: remove `already_exists`, retorna `success:true` também para conta existente sem enviar código ou alterar a conta; usa o cooldown privado antes da consulta. Falhas operacionais de envio continuam sendo informadas; não há garantia de indistinguibilidade temporal ou durante falha do provedor.
- `Login`: resposta genérica e caminhos sempre disponíveis para entrar/recuperar senha, sem painel que confirme existência de email. Removido log de perfil completo/identificador nessa navegação.
- `validate-token`: logs sem email/código; rota legada passa a usar o consumo atômico limitado a cinco tentativas já utilizado por `create-user`. Não retorna token nem cria sessão. Consumidores externos dessa rota não foram testados.
- `send-email-via-resend` e `update-password-admin`: removidos logs de destinatário, OTP, tamanho de senha e corpos de erros; mantidos eventos operacionais.
- `update-password-admin`: verifica bloqueio pela identidade autenticada e requisitos de senha antes da atualização privilegiada. Notificação usa JWT do usuário, não service_role com destinatário no corpo. Falha da notificação não desfaz uma senha já salva.
- `DashboardSecurity`: exige `success:true` na resposta de atualização e remove envio duplicado de notificação pela interface.

### Fronteiras e pendências

- Nenhuma alteração/republicação/teste de `trigger-integration`, `dispatch-webhook`, outros chamadores n8n ou chamada Pix. Checkout, frete, estoque, cupons e pontos não foram reescritos nesta etapa. Mercado Pago permanece bloqueado.
- Não foram feitos pedidos, cobranças, usuários, emails, uploads, emissão de provas ou gravações de estoque para testes.
- Abuso do checkout anônimo, notificações desvinculadas de evento real, concorrência dos bônus, intenção de visibilidade de catálogo/motoristas e regra comercial de endereço permanecem pendentes nesta revisão. A seção seguinte atualiza o estado da notificação de senha. Os demais pontos não foram fechados por suposição nem por bloqueio do convidado.
- DK - ADM e fontes implantadas não foram inspecionados nesta etapa; não afirmar compatibilidade ponta a ponta ou segurança total. Alterações de Edge Functions seguem publicação gerenciada; TypeScript/build do frontend não comprovam execução Deno ou entrega real.

## Notificação vinculada à troca de senha e revisão somente-leitura do checkout

### Implementado

- Nova tabela privada `password_change_notifications`: UUID de evento, vínculo com auth.users, hash de prova aleatória de 256 bits, validade de dez minutos e estados queued/processing/sent/failed. RLS habilitada, sem acesso PUBLIC/anon/authenticated; service_role com CRUD. Nenhum evento de teste foi inserido.
- `update-password-admin` cria o evento somente após resposta de sucesso da API Auth na atualização da senha. A prova é enviada apenas entre funções internas; nunca é devolvida ao navegador ou registrada em logs. Falha de criação/envio do evento não muda o sucesso de uma senha já salva.
- `notify-password-change` não aceita mais JWT de cliente/equipe para solicitar email. Exige credencial interna e prova correspondente ao evento. UPDATE condicional em queued faz claim atômico: repetição, concorrência, expiração e token errado não liberam outro envio. Destinatário vem da conta vinculada ao evento, não de campos arbitrários da requisição.
- `send-email-via-resend`: chave Resend idempotente por evento de senha; nome do template é escapado. Outros tipos de email e suas chamadas não foram substituídos.
- Resultado do serviço de email deve ser `success:true`. A entrega só é marcada como sent após confirmação. Falhas ficam failed ou processing em caso de interrupção, sem retry automático; entrega real não é garantida. São permitidas notificações distintas para alterações de senha distintas realmente concluídas.
- Verificados RLS/grants e negativas de SELECT sob anon/authenticated com LIMIT 0, sem retornar dados. Sem teste positivo de senha, email, prova real, concorrência ou Resend; execução publicada das três funções não foi reconfirmada.

### Checkout: achados de leitura, nenhuma alteração

- A interface local Pix exige sessão e chama `create_pending_order_from_local_cart`. Os dois overloads desse RPC negam EXECUTE a anon. O botão desabilitado/isSubmitting da interface não é um limite de API.
- `create_order` e `create_guest_order` continuam executáveis por anon/authenticated. As definições lidas calculam preços/frete no banco e deduzem estoque com UPDATE condicional `stock_quantity >= quantidade`, abortando em insuficiência. Portanto não foi constatado o bypass simples de estoque negativo nesses caminhos.
- Nas definições e nos triggers habilitados de orders inspecionados, não foi encontrado CAPTCHA, cooldown ou limite de pedidos pendentes para a criação como convidado. Risco residual: chamadas públicas automatizadas podem criar pedidos pendentes e reservar estoque; não foi demonstrado por criação de pedidos nem testado em carga.
- RPCs de bônus de ticket/recorrência/indicação/aniversário e auxiliares de decremento de estoque inspecionados não têm EXECUTE para anon/authenticated. Isso reduz chamadas diretas, mas não comprova idempotência/concorrência dos triggers. A revisão de bônus permanece pendente.
- Checkout, triggers de pedidos, frete, estoque, pontos e integrações n8n/Pix não foram alterados nem executados. Mercado Pago continua bloqueado. Workflows externos e DK - ADM não foram testados.
