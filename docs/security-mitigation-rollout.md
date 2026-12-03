# Mitigações aplicadas após autorização

Esta seção atualiza as pendências da investigação anterior. O banco é compartilhado com DK - ADM (`jrlozhhvwqfmjtkmvukf`). Alterações SQL foram aplicadas diretamente ao banco; nenhum arquivo de migração foi escrito manualmente.

## Estoque

- `return_order_stock`: DELETE de pedido já Cancelado não devolve estoque novamente. Repetir o cancelamento também não devolve novamente. A linha do pedido é serializada pelo UPDATE/DELETE do PostgreSQL.
- Qualquer transição de Cancelado para outro status passa pelo mesmo trigger e chama `reserve_reactivated_order_stock`. Isso cobre o RPC administrativo e atualizações diretas de status.
- Reserva verifica disponibilidade por UPDATE condicional, abortando a transação inteira em insuficiência. Produtos, variações e kits são tratados separadamente. Quantidades repetidas são debitadas integralmente, sem `UPDATE FROM` que considere apenas uma linha correspondente e sem `GREATEST(0,...)` escondendo falta de estoque.
- Produtos pais são bloqueados antes das variações para reduzir conflitos com a sincronização de estoque. O resolver histórico por nome foi mantido em devolução e usado na reserva; reativação com variação não identificada, produto excluído ou pedido sem itens exige revisão.
- `reativar_pedido(bigint)` mantém o resultado JSON, exige equipe administrativa não bloqueada e bloqueia a linha do pedido. Seu débito separado foi removido: o trigger faz a reserva. Falha de disponibilidade retorna `success:false` sem efetivar status/estoque/bônus.
- Não houve ajuste retroativo de estoque, pedidos ou saldos. Pedidos históricos incoerentes e outros escritores externos que façam ajustes manuais separados não foram conciliados.

## Pontos e indicação

- `process_referral_bonus` é o único caminho ativo de concessão de indicação nos triggers de pagamento e entrega. Faz lock transacional por indicado, verifica concessões anteriores, bloqueia a indicação e só credita após UPDATE condicionado a `registered` com RETURNING bem-sucedido.
- Vínculos duplicados históricos do mesmo indicado não geram múltiplos créditos. Após a concessão, os vínculos ainda registrados daquele indicado são encerrados como rewarded; não houve limpeza retroativa de dados.
- `link_referral` usa o mesmo lock e não cria outro vínculo quando o indicado já possui um registro.
- `serialize_order_rewards` bloqueia o processamento por cliente antes das transições de pagamento/entrega. Ticket e recorrência usam o mesmo lock, verificam pedido/cliente/status no servidor e mantêm a conferência do histórico. O valor de ticket vem do pedido, não do argumento informado.
- A rotina automática de aniversário agora bloqueia o perfil antes de verificar o histórico, assim como a rotina administrativa já fazia.
- Pontos de compra por entrega exigem também status elegível de pagamento. Se a entrega vier antes, a posterior confirmação de pagamento pode processar os pontos uma vez. Multiplicadores e configuração de pontos em dobro foram preservados.
- A regra histórica de indicação continua permitindo concessão na primeira compra paga ou no caminho de entrega elegível quando ainda não houve recompensa. Não foram reescritos saldos ou históricos de fidelidade.
- Não foi feita uma conciliação contábil de todas as fontes históricas de pontos, incluindo créditos de finalização versus créditos por entrega.

## Limites de checkout

- Trigger `limit_public_order_reservations` impõe os limites no servidor, inclusive para RPCs públicos: até cinco criações em quinze minutos e até dois pedidos pendentes por conta/email/telefone/documento correspondente. Identidades são bloqueadas em ordem estável para serializar tentativas concorrentes.
- Convidado precisa informar email, telefone e documento com formato válido. Isso não equivale a prova de titularidade desses dados.
- Acesso interno confiável e equipe administrativa não bloqueada são isentos do limite de frequência/reservas; clientes autenticados comuns não são isentos.
- RPCs `create_order`, `create_guest_order` e os dois overloads de `create_pending_order_from_local_cart` limitam o carrinho a trinta linhas e cem unidades. Para compras maiores, a resposta orienta contato com a loja.
- Parâmetros e resultados dos RPCs não foram alterados; cálculos de frete/preço/cupons e o fluxo da interface Pix foram preservados. Novas rejeições de limite/estoque são intencionais e também podem afetar chamadores externos desses RPCs.
- Esses limites reduzem reservas repetidas, mas não impedem abuso distribuído com identidades inventadas, nem substituem CAPTCHA, limites de rede ou idempotência de requisição.

## Notificação de senha

- Trigger privado `queue_password_change_notification`, AFTER UPDATE OF encrypted_password em auth.users, cria a notificação quando o hash de senha existente muda. Abrange `change-password`, `update-password-admin`, Auth UI do ADM e chamadas diretas ao Auth do mesmo projeto, sem depender de uma chamada do navegador.
- INSERT de usuário e mudança de senha vazia para senha inicial não geram esse aviso. Mudanças internas de hash/rehash também podem gerar aviso; o trigger observa a credencial armazenada, não a intenção da interface.
- A fila e o envio pg_net participam da transação Auth; requisição revertida não gera envio confirmado. Falha ao enfileirar não impede a alteração de senha e registra apenas aviso operacional.
- `notify-password-change` autentica uma capacidade aleatória de 256 bits, vinculada ao UUID, hash privado, estado queued e validade de dez minutos. Não precisa de JWT service_role na requisição do banco. ID, JWT de usuário/equipe ou token inventado não liberam envio.
- A prova só circula entre o trigger e o endpoint; não retorna ao navegador. RLS/grants da tabela continuam privados. Destinatário continua derivado da conta, e a chave Resend permanece idempotente por evento.
- A criação explícita de evento em `update-password-admin` foi removida para evitar dois avisos para a mesma atualização.
- Não foram criados hooks de autenticação, alterados segredos ou ativados retries automáticos. Entregas failed/processing ou eventos expirados ainda precisam de conciliação. Entrega real não foi testada.

## Resposta pública de cadastro/recuperação

- `generate-token` responde depois do CAPTCHA/cooldown e antes da consulta de existência ou do envio. Consulta e envio executam em tarefa de background mantida por `EdgeRuntime.waitUntil`. Falha do provedor não altera a resposta pública conforme existência de conta.
- `forgot-password` usa cooldown por hash de email com namespace recovery antes da consulta, inclusive para emails inexistentes. Solicitação pública com CAPTCHA também executa consulta/envio em background; sessão verificada pedindo recuperação para seu próprio email mantém feedback de falha de entrega/redirect.
- Validações de link Auth, callback explícito e verificação da allowlist foram preservadas. A resposta success significa solicitação aceita, não comprovação de email entregue.
- Isso remove a espera ligada à existência/envio nesses handlers públicos, mas não comprova indistinguibilidade temporal de toda a infraestrutura. Background não é uma fila durável de retries; limites de execução/falhas continuam possíveis.

## Verificação realizada

- TypeScript do workspace e build de produção passaram. Avisos não bloqueantes: base Browserslist antiga e importação estática/dinâmica do cliente Supabase. Build frontend não valida execução positiva de SQL/Deno.
- Definições SQL finais, grants privados e gatilhos habilitados foram conferidos no banco conectado.
- Testes negativos: reserva de pedido inexistente recusada; reativação sob authenticated sem identidade retorna Acesso negado; auxiliar de reserva não executável por authenticated.
- Sondas HTTP publicadas sem dados de clientes: notify-password-change com corpo vazio retornou 400; com UUID inexistente/prova inventada retornou 409; update-password-admin vazio retornou success:false/unauthorized; generate-token e forgot-password vazios retornaram 400/email inválido.
- Não foram criados pedidos, usuários, eventos de senha, códigos, links, cobranças ou emails para teste. Não foram executadas movimentações de estoque nem alterações de saldos de clientes.
- Testes positivos/concorrentes reais, execução de background com envio, pagamento tardio, entrega de notificação e integração ponta a ponta do ADM não foram realizados. As negativas não substituem esses testes.

## Pendências explícitas

1. Integrar CAPTCHA de checkout validado no servidor e bloquear bypass por chamada direta dos RPCs públicos. A loja não possui chamador frontend de create_guest_order/create_order; os clientes externos precisam ser identificados e adaptados antes de exigir esse novo contrato.
2. Integrar chave aleatória de idempotência de criação ao cliente e persistência atômica do resultado no servidor. Não foi aplicado deduplicador por email/CPF/carrinho que pudesse devolver provas de acesso de outro pedido a alguém que adivinhasse os dados.
3. Aplicar limite confiável de rede/IP e proteção distribuída em gateway/Edge, sem tratar headers enviados pelo navegador como IP confiável.
4. Confirmar que DK - ADM e integrações não fazem débito/devolução manual adicional após mudar status ou chamar reativar_pedido. O novo trigger é a autoridade de reserva na reativação.
5. Executar testes controlados de concorrência e negócio, entrega real de email e conciliação de dados históricos.

`trigger-integration`, `dispatch-webhook`, fontes de Pix/n8n e cobrança Mercado Pago não foram editados nem sondados nesta etapa. Triggers de estoque/pontos são compartilhados e suas novas garantias também se aplicam às mudanças de status feitas por integrações; incompatibilidades de estoque exigem conciliação, não reativação ignorando disponibilidade. Não declarar segurança total ou compatibilidade externa testada.
