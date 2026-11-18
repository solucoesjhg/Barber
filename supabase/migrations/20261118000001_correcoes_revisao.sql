-- ================================================================
--  Correções da revisão de 11/11/2026
-- ================================================================
-- 1) A 20261112000001_seguranca deu EXECUTE em TODAS as funções ao
--    authenticated. Com isso voltaram a ficar abertas funções internas
--    que não conferem permissão nem loja (só são chamadas por dentro de
--    finalizar_venda, editar_venda, fechar_caixas_no_horario etc.).
--    Ex.: qualquer usuário logado conseguia inserir itens numa venda de
--    outra loja, baixar o estoque dela e gerar comissões.
--    Elas continuam funcionando quando chamadas pelas funções do app
--    (SECURITY DEFINER rodam como o dono) e pelo pg_cron.
-- 2) gerar_comissoes_venda passa a ignorar itens que já têm comissão:
--    chamada duas vezes, não duplica.

-- ── 1) Funções internas: fora da API ─────────────────────────────
REVOKE EXECUTE ON FUNCTION
  public.inserir_itens_venda(uuid, uuid, jsonb, boolean, jsonb, text),
  public.gerar_comissoes_venda(uuid),
  public.lancar_taxa_venda(uuid),
  public.fechar_caixas_vencidos(uuid),
  public.saldo_dinheiro_caixa(uuid),
  public.permissao_efetiva(uuid, text),
  public.permissoes_json(uuid),
  public.taxa_maquininha(uuid, text, integer),
  public.validar_conta_movimento(text, uuid),
  public.validar_itens_venda(uuid, jsonb, boolean),
  public.validar_maquininha(uuid, text, uuid),
  public.validar_parcelas(uuid, text, integer),
  public.validar_valores_parcelas(numeric[], integer, numeric),
  public.validar_vencimentos(date[], integer)
FROM PUBLIC, anon, authenticated;

-- ── 2) Comissões: uma por item da venda ──────────────────────────
CREATE OR REPLACE FUNCTION public.gerar_comissoes_venda(p_comanda_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_comanda  RECORD;
  v_item     RECORD;
  v_desconta BOOLEAN;
  v_pct      NUMERIC(5,2);
  v_bruto    NUMERIC(10,2);
  v_taxa     NUMERIC(10,2);
  v_fator    NUMERIC;
BEGIN
  SELECT id, empresa_id, taxa_percentual, acrescimo, total, desconto INTO v_comanda FROM public.comandas WHERE id = p_comanda_id;
  SELECT COALESCE(comissao_desconta_taxa, true) INTO v_desconta FROM public.configuracoes WHERE empresa_id = v_comanda.empresa_id;
  -- Taxa repassada ao cliente: a loja não perdeu nada, a base fica cheia.
  v_desconta := COALESCE(v_desconta, true) AND COALESCE(v_comanda.acrescimo, 0) = 0;
  v_fator := CASE WHEN COALESCE(v_comanda.total, 0) + COALESCE(v_comanda.desconto, 0) > 0
                  THEN v_comanda.total / (v_comanda.total + COALESCE(v_comanda.desconto, 0)) ELSE 1 END;

  FOR v_item IN
    SELECT id, tipo, referencia_id, quantidade, preco_unitario, profissional_id
    FROM public.itens_comanda WHERE comanda_id = p_comanda_id AND profissional_id IS NOT NULL
      -- Item que já tem comissão não ganha outra (a função pode rodar de novo).
      AND NOT EXISTS (SELECT 1 FROM public.comissoes c WHERE c.item_comanda_id = itens_comanda.id)
  LOOP
    v_pct := NULL;
    IF v_item.tipo = 'servico' THEN
      SELECT comissao_percentual INTO v_pct FROM public.servicos WHERE id = v_item.referencia_id AND empresa_id = v_comanda.empresa_id;
    ELSE
      SELECT comissao_percentual INTO v_pct FROM public.produtos WHERE id = v_item.referencia_id AND empresa_id = v_comanda.empresa_id;
    END IF;
    IF v_pct IS NULL THEN
      SELECT comissao_percentual INTO v_pct FROM public.profissionais WHERE id = v_item.profissional_id AND empresa_id = v_comanda.empresa_id;
    END IF;
    CONTINUE WHEN v_pct IS NULL OR v_pct <= 0;

    v_bruto := ROUND(v_item.preco_unitario * v_item.quantidade * v_fator, 2);
    v_taxa  := CASE WHEN v_desconta THEN ROUND(v_bruto * v_comanda.taxa_percentual / 100, 2) ELSE 0 END;

    INSERT INTO public.comissoes (profissional_id, comanda_id, item_comanda_id, valor_base, taxa_valor, percentual, valor_comissao, status, empresa_id)
    VALUES (v_item.profissional_id, p_comanda_id, v_item.id, v_bruto - v_taxa, v_taxa, v_pct,
            ROUND((v_bruto - v_taxa) * v_pct / 100, 2), 'pendente', v_comanda.empresa_id);
  END LOOP;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.gerar_comissoes_venda(uuid) FROM PUBLIC, anon, authenticated;
