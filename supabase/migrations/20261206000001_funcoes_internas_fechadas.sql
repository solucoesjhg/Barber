-- ================================================================
--  Funções internas deixam de ser chamáveis pela API
-- ================================================================
-- Estas funções são peças internas da venda e do caixa: só devem ser
-- chamadas por outras funções do banco (finalizar_venda, editar_venda,
-- salvar_comanda, fechar_caixa, abrir_caixa, fechar_caixas_no_horario)
-- ou pelo pg_cron. Elas NÃO conferem permissão nem loja, porque quem as
-- chama já conferiu.
--
-- O problema: a migração 20261112 deu EXECUTE em todas as funções ao
-- usuário logado e só tirou o de gerar_recebiveis_cartao. Com isso,
-- qualquer usuário logado (até um sem loja) conseguia chamá-las direto
-- pela API. Testado num banco local com todas as migrações:
--   * gerar_comissoes_venda(id): um profissional que vê a própria
--     comissão (e o id da venda nela) chama a função várias vezes e
--     multiplica a comissão a receber (R$ 20 virou R$ 200 em 10 chamadas).
--   * aplicar_pagamentos_venda(...): apaga os pagamentos e o fiado de
--     uma venda e grava outros, inclusive em venda de OUTRA loja.
--   * inserir_itens_venda(...): põe itens em qualquer comanda e baixa
--     estoque de qualquer loja informada em p_empresa.
--   * saldo_dinheiro_caixa(id): lê o saldo do caixa de outra loja.
--
-- As funções que chamam estas são SECURITY DEFINER (rodam como dono do
-- banco), então continuam funcionando: tirar o EXECUTE do usuário logado
-- não muda nada no app. Nenhuma tela chama estas funções direto.
--
-- Pode rodar de novo sem problema (idempotente).

REVOKE EXECUTE ON FUNCTION public.inserir_itens_venda(UUID, UUID, JSONB, BOOLEAN, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.gerar_comissoes_venda(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.lancar_taxa_venda(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.aplicar_pagamentos_venda(UUID, JSONB, UUID, TEXT, DATE, JSONB, UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fechar_caixas_vencidos(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.saldo_dinheiro_caixa(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.taxa_maquininha(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validar_itens_venda(UUID, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validar_maquininha(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.validar_parcelas(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;

-- O service_role (painel/servidor) continua podendo chamar, como antes.
GRANT EXECUTE ON FUNCTION public.inserir_itens_venda(UUID, UUID, JSONB, BOOLEAN, JSONB, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.gerar_comissoes_venda(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.lancar_taxa_venda(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.aplicar_pagamentos_venda(UUID, JSONB, UUID, TEXT, DATE, JSONB, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.fechar_caixas_vencidos(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.saldo_dinheiro_caixa(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.taxa_maquininha(UUID, TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.validar_itens_venda(UUID, JSONB, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.validar_maquininha(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.validar_parcelas(UUID, TEXT, INTEGER) TO service_role;
