-- ================================================================
--  Comandas, custo do serviço e excluir profissional (15/12/2026)
-- ================================================================
-- 1) Custo do serviço: itens_comanda.custo_servico (por unidade), que o
--    profissional informa na venda (ex.: tatuagem de 700 com 300 de
--    material). Aparece nos relatórios de vendas. Não muda a comissão.
--    Fica numa coluna própria (e legível pela API) porque custo_unitario
--    é o custo dos produtos, escondido de quem não vê custo.
-- 2) Comanda aberta sem itens: dá para abrir a comanda só com o cliente
--    e incluir serviço/produto depois.
-- 3) Excluir profissional: excluir_profissional(). Sem histórico, apaga
--    de vez. Com histórico (vendas, comissões, agenda, vales), arquiva:
--    fica inativo, some da lista de Profissionais e das escolhas, e os
--    relatórios antigos continuam com o nome dele.
--
-- Pode rodar de novo sem problema (idempotente).

-- ── 1) Custo do serviço ─────────────────────────────────────────
ALTER TABLE public.itens_comanda ADD COLUMN IF NOT EXISTS custo_servico NUMERIC(10,2);
GRANT SELECT (custo_servico) ON public.itens_comanda TO authenticated;

-- Mesmo corpo da 20261104000001; muda só a gravação de custo_servico.
CREATE OR REPLACE FUNCTION public.inserir_itens_venda(p_comanda_id UUID, p_empresa UUID, p_itens JSONB, p_baixar_estoque BOOLEAN, p_custos JSONB DEFAULT '{}'::jsonb, p_motivo TEXT DEFAULT 'Venda PDV')
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item     JSONB;
  v_qtd      INTEGER;
  v_produto  UUID;
  v_custo    NUMERIC(10,2);
  v_custo_sv NUMERIC(10,2);
  v_regra    TEXT;
  v_estoque  NUMERIC;
BEGIN
  SELECT COALESCE(estoque_zerado, 'avisar') INTO v_regra FROM public.configuracoes WHERE empresa_id = p_empresa;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens)
  LOOP
    v_qtd := (v_item->>'quantidade')::INTEGER;
    v_produto := CASE WHEN v_item->>'tipo' = 'produto' THEN (v_item->>'referencia_id')::UUID END;
    v_custo := NULL;
    v_custo_sv := CASE WHEN v_item->>'tipo' = 'servico' THEN NULLIF(v_item->>'custo_servico', '')::NUMERIC END;
    IF v_custo_sv IS NOT NULL AND v_custo_sv < 0 THEN
      RAISE EXCEPTION 'Custo inválido para "%".', v_item->>'nome';
    END IF;
    IF v_custo_sv = 0 THEN v_custo_sv := NULL; END IF;
    -- Loja que bloqueia venda sem estoque: o produto precisa ter a quantidade.
    IF v_produto IS NOT NULL AND p_baixar_estoque AND v_regra = 'bloquear' THEN
      SELECT estoque_atual INTO v_estoque FROM public.produtos WHERE id = v_produto AND empresa_id = p_empresa;
      IF COALESCE(v_estoque, 0) < v_qtd THEN
        RAISE EXCEPTION 'Sem estoque de "%" (tem %, a venda pede %).', v_item->>'nome', COALESCE(v_estoque, 0), v_qtd;
      END IF;
    END IF;
    IF v_produto IS NOT NULL AND p_baixar_estoque THEN
      IF COALESCE(p_custos, '{}'::jsonb) ? v_produto::TEXT THEN
        v_custo := (p_custos->>v_produto::TEXT)::NUMERIC;
      ELSE
        SELECT preco_custo INTO v_custo FROM public.produtos WHERE id = v_produto AND empresa_id = p_empresa;
      END IF;
    END IF;

    INSERT INTO public.itens_comanda (comanda_id, tipo, referencia_id, nome, quantidade, preco_unitario, profissional_id, custo_unitario, custo_servico, empresa_id)
    VALUES (p_comanda_id, v_item->>'tipo', (v_item->>'referencia_id')::UUID, v_item->>'nome', v_qtd,
            (v_item->>'preco_unitario')::NUMERIC, NULLIF(v_item->>'profissional_id', '')::UUID, v_custo, v_custo_sv, p_empresa);

    IF v_produto IS NOT NULL AND p_baixar_estoque THEN
      UPDATE public.produtos SET estoque_atual = estoque_atual - v_qtd
      WHERE id = v_produto AND empresa_id = p_empresa;
      INSERT INTO public.movimentacoes_estoque (produto_id, tipo, quantidade, motivo, referencia_tipo, referencia_id, empresa_id)
      VALUES (v_produto, 'venda', -v_qtd, p_motivo, 'comanda', p_comanda_id, p_empresa);
    END IF;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.inserir_itens_venda(UUID, UUID, JSONB, BOOLEAN, JSONB, TEXT) FROM PUBLIC, anon, authenticated;

-- ── 2) Comanda aberta sem itens ─────────────────────────────────
-- Mesmo corpo da 20261101000001; sem itens, a comanda fica com total 0.
CREATE OR REPLACE FUNCTION public.salvar_comanda(
  p_comanda_id     UUID,
  p_cliente_nome   TEXT,
  p_cliente_id     UUID,
  p_itens          JSONB,
  p_agendamento_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_empresa  UUID := public.minha_empresa();
  v_id       UUID;
  v_subtotal NUMERIC(10,2) := 0;
  v_cliente  TEXT := NULLIF(trim(p_cliente_nome), '');
  v_vazia    BOOLEAN := p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0;
BEGIN
  IF NOT public.tem_permissao('pdv', true) THEN
    RAISE EXCEPTION 'Você não tem permissão para registrar vendas.';
  END IF;
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'Seu usuário ainda não está vinculado a nenhuma loja.';
  END IF;
  IF p_agendamento_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.agendamentos WHERE id = p_agendamento_id AND empresa_id = v_empresa) THEN
    RAISE EXCEPTION 'Agendamento não encontrado.';
  END IF;
  IF NOT v_vazia THEN
    v_subtotal := public.validar_itens_venda(v_empresa, p_itens, false);
  END IF;

  IF p_comanda_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.comandas
    WHERE id = p_comanda_id AND empresa_id = v_empresa AND status = 'aberta'
    FOR UPDATE;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Comanda não encontrada ou já fechada.';
    END IF;
    DELETE FROM public.itens_comanda WHERE comanda_id = v_id;
    UPDATE public.comandas
    SET cliente_nome = COALESCE(v_cliente, 'Balcão'), cliente_id = COALESCE(p_cliente_id, cliente_id),
        total = v_subtotal, agendamento_id = COALESCE(p_agendamento_id, agendamento_id)
    WHERE id = v_id;
  ELSE
    INSERT INTO public.comandas (cliente_id, cliente_nome, status, total, agendamento_id, empresa_id, usuario_id)
    VALUES (p_cliente_id, COALESCE(v_cliente, 'Balcão'), 'aberta', v_subtotal, p_agendamento_id, v_empresa, auth.uid())
    RETURNING id INTO v_id;
  END IF;

  -- Comanda aberta não mexe no estoque, no caixa nem nas comissões.
  IF NOT v_vazia THEN
    PERFORM public.inserir_itens_venda(v_id, v_empresa, p_itens, false);
  END IF;
  RETURN v_id;
END;
$$;
GRANT EXECUTE ON FUNCTION public.salvar_comanda(UUID, TEXT, UUID, JSONB, UUID) TO authenticated;

-- ── 3) Excluir profissional ─────────────────────────────────────
ALTER TABLE public.profissionais ADD COLUMN IF NOT EXISTS excluido_em TIMESTAMPTZ;

-- Devolve 'excluido' (apagado de vez) ou 'arquivado' (tinha histórico).
CREATE OR REPLACE FUNCTION public.excluir_profissional(p_profissional_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_empresa  UUID := public.minha_empresa();
  v_nome     TEXT;
  v_futuros  INTEGER;
  v_historia BOOLEAN;
BEGIN
  IF NOT public.tem_permissao('profissionais', true) THEN
    RAISE EXCEPTION 'Você não tem permissão para excluir profissionais.';
  END IF;

  SELECT nome INTO v_nome FROM public.profissionais
  WHERE id = p_profissional_id AND empresa_id = v_empresa AND excluido_em IS NULL;
  IF v_nome IS NULL THEN
    RAISE EXCEPTION 'Profissional não encontrado.';
  END IF;

  -- Horário marcado daqui pra frente: precisa passar pra outro profissional
  -- (ou cancelar) antes, senão o cliente fica sem atendimento.
  SELECT count(*) INTO v_futuros FROM public.agendamentos
  WHERE profissional_id = p_profissional_id AND empresa_id = v_empresa
    AND data_hora >= now() AND status IN ('pendente', 'confirmado', 'em_atendimento');
  IF v_futuros > 0 THEN
    RAISE EXCEPTION '% tem % % na agenda. Passe para outro profissional ou cancele antes de excluir.',
      v_nome, v_futuros, CASE WHEN v_futuros = 1 THEN 'horário marcado' ELSE 'horários marcados' END;
  END IF;

  v_historia := EXISTS (SELECT 1 FROM public.itens_comanda WHERE profissional_id = p_profissional_id)
    OR EXISTS (SELECT 1 FROM public.comissoes WHERE profissional_id = p_profissional_id)
    OR EXISTS (SELECT 1 FROM public.agendamentos WHERE profissional_id = p_profissional_id)
    OR EXISTS (SELECT 1 FROM public.vales_profissional WHERE profissional_id = p_profissional_id)
    OR EXISTS (SELECT 1 FROM public.fechamentos_comissao WHERE profissional_id = p_profissional_id);

  IF v_historia THEN
    -- Arquiva: vendas, comissões e vales continuam ligados a ele.
    UPDATE public.profissionais SET ativo = false, excluido_em = now()
    WHERE id = p_profissional_id AND empresa_id = v_empresa;
    DELETE FROM public.profissional_servicos WHERE profissional_id = p_profissional_id;
    RETURN 'arquivado';
  END IF;

  DELETE FROM public.profissionais WHERE id = p_profissional_id AND empresa_id = v_empresa;
  RETURN 'excluido';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.excluir_profissional(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.excluir_profissional(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
