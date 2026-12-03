# Correções de segurança — estado da retomada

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

## Pendências — não declarar auditoria encerrada

1. **`send-auth-hook` bloqueado por configuração:** usuário confirmou que ainda não configurou o segredo por não entender a diferença para o Resend. `SEND_EMAIL_HOOK_SECRET` não consta na lista disponível. O endpoint ativo não foi alterado para fail-closed sem esse segredo, pois isso interromperia emails caso o hook esteja habilitado. Continuam pendentes remover o fallback, corrigir links para origem Supabase, escape HTML e logs. Documentação oficial foi consultada: mudança segura de email usa token_hash_new para email atual e token_hash para novo email; não inverter com base apenas no sufixo.
2. **Implantação:** sondas HTTP retornaram versão antiga de get-order-public e process-mercadopago-payment; a nova issue-order-access retornou função inexistente. Portanto, não afirmar que as proteções locais das Edge Functions estão ativas em produção. A publicação gerenciada ocorre fora dos testes de build; precisa ser rechecado o runtime após a finalização. Não foram encontrados logs de implantação que expliquem o estado.
3. Conferir/ajustar chamadores de outros aplicativos e n8n para novos contratos de autorização/provas de convidados. Inventário do repositório/SQL concluído, mas não há acesso aos workflows externos. Não houve teste ponta a ponta.
4. Validar envio de emails pelo novo trigger em ambiente controlado autorizado. Nenhum email foi enviado em testes. Validação de CPF concorrente com gravações reais e emissão/uso real de prova não foram executadas para respeitar a restrição de não criar/modificar dados de clientes em testes.
5. Antes da ativação do cartão: configurar `MERCADOPAGO_ACCESS_TOKEN` e `MERCADOPAGO_WEBHOOK_SECRET` nos secrets do Supabase e chave pública do SDK no cadastro permitido; configurar webhook de pagamentos com assinatura no Mercado Pago. Essas credenciais não constam na lista disponível. Não colocar access token no navegador/app_settings público. A ativação continua exigindo autorização explícita.
6. Validar assinatura/retries/idempotência e retornos aprovado/recusado/em análise em ambiente de teste autorizado, incluindo notificação oficial assinada.
7. Revisar conciliação de pagamentos tardios em pedidos cancelados e operações administrativas concorrentes antes de ativar. Reembolso automático, débito, IPN legado/merchant_order e mudanças no A5 não foram implementados.

### Configuração do hook sem trocar o Resend

O Resend continua enviando os emails, usando a RESEND_API_KEY existente. O segredo do hook é outro: ele permite verificar que o pedido de envio veio do Supabase Auth.

1. No projeto atual, abrir Authentication → Hooks → Send Email. Usar o hook existente que aponta para `https://jrlozhhvwqfmjtkmvukf.supabase.co/functions/v1/send-auth-hook`. Se não existir, conferir o fluxo atual antes de criar/ativar outro hook.
2. Gerar/copiar o segredo de assinatura do hook e salvar a configuração do hook. Não trocar a chave Resend.
3. Em Edge Functions → Manage Secrets, salvar `SEND_EMAIL_HOOK_SECRET` com o valor completo gerado no passo anterior, no mesmo projeto.
4. Confirmar apenas que foi salvo; nunca colar o valor no chat. Depois verificar sua presença e concluir a alteração do handler e testes de assinatura sem destinatários reais.

## Verificação realizada

- TypeScript do workspace passou sem erros.
- Verificadas colunas dos contratos usados, RLS/grants das quatro tabelas privadas e grants dos RPCs de pagamentos.
- Testada negação da finalização sob papel anônimo com ID nulo, sem alteração de pedidos.
- Testada negação de check_cpf_exists/issue_store_order_access sob authenticated sem identidade e entradas nulas; grants anon negados e sigilo/RLS de provas confirmados. Guard de documento instalado e habilitado. Nenhuma gravação de perfil foi feita.
- Verificado por diff que `trigger-integration` não tem alterações.
- Sondas HTTP sem dados de clientes: get-order-public com ID 0 retornou 404 de versão antiga (local atual retornaria 400); issue-order-access com corpo vazio retornou 404/função não publicada; send-auth-hook com corpo vazio retornou 400/invalid payload, confirmando que ainda não está no handler fail-closed por assinatura; health de cartão retornou 200 da versão antiga.
- POST vazio ao processador de cartão retornou 503/card_payment_maintenance, confirmando bloqueio de novas cobranças sem fornecer pedido, cartão, pagador ou chamar processamento real.
- Nenhum teste de aprovação, cobrança, envio ou estoque foi executado; nenhum link de acesso foi emitido. Ausência de erros em logs filtrados não comprova implantação ou funcionamento ponta a ponta.
- TypeScript e novo build de produção passaram após as alterações de CPF/recuperação de links. Avisos não bloqueantes: base Browserslist antiga e importação estática/dinâmica do mesmo cliente Supabase. O build Vite não comprova publicação/execução das Edge Functions Deno.
