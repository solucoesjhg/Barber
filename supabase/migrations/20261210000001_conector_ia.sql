-- ================================================================
--  Conector de IA (piloto JHG): API somente leitura para agentes de IA
-- ================================================================
-- O Barber ERP é o primeiro sistema ligado ao Conector Universal de IA
-- da JHG. Um agente de IA (Custom GPT, Claude, Gemini, Muse...) consulta
-- a loja por uma chave de API, através da Edge Function conector-ia,
-- sem login de usuário e sem acesso às tabelas.
--
-- 1) Esquema jhg com as três views padrão do contrato
--    (vw_jhg_produtos, vw_jhg_produto_detalhes, vw_jhg_clientes). O
--    esquema NÃO é exposto pela API do Supabase e ninguém do app tem
--    USAGE nele: só as funções abaixo (SECURITY DEFINER) leem as views.
--    LGPD: as views não trazem CPF, endereço, telefone, e-mail nem dados
--    bancários; só códigos internos, nomes e situação.
-- 2) ia_chaves: chaves de API por loja. Só o hash SHA-256 é guardado;
--    a chave aparece uma única vez, na criação. Cada chave diz se mostra
--    o custo dos produtos e qual o desconto máximo (preço mínimo).
-- 3) ia_requisicoes: log das consultas (recurso, status, quantidade de
--    resultados e tempo). Não guarda o termo buscado nem o resultado.
-- 4) criar_chave_ia / revogar_chave_ia / listar_chaves_ia: só o
--    administrador da loja.
-- 5) ia_consultar: o motor da API, só para o service_role (a Edge
--    Function). No máximo 15 itens por resposta, JSON sem campos nulos,
--    instrução de parada quando não acha nada e trava de 30 consultas
--    por minuto por chave, para o agente não entrar em loop.
--
-- Pode rodar de novo sem problema (idempotente).
-- ================================================================

-- ── Índices que as views usam ─────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_itens_comanda_produto ON public.itens_comanda (referencia_id) WHERE tipo = 'produto';
CREATE INDEX IF NOT EXISTS idx_contas_receber_cliente ON public.contas_receber (cliente_id);
CREATE INDEX IF NOT EXISTS idx_comandas_cliente ON public.comandas (cliente_id);

-- ── 1) Esquema e views do contrato ────────────────────────────────
CREATE SCHEMA IF NOT EXISTS jhg;
REVOKE ALL ON SCHEMA jhg FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA jhg FROM anon, authenticated';
  END IF;
END;
$$;

-- Texto em minúsculas e sem acento, para a busca.
CREATE OR REPLACE FUNCTION jhg.sem_acento(p_texto TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT translate(lower(COALESCE(p_texto, '')),
    'áàâãäéèêëíìîïóòôõöúùûüçñ',
    'aaaaaeeeeiiiiooooouuuucn');
$$;

-- Palavras da busca, já sem acento e com % e _ escapados para o LIKE.
-- NULL = sem busca (tudo casa).
CREATE OR REPLACE FUNCTION jhg.palavras_busca(p_busca TEXT)
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN COALESCE(trim(p_busca), '') = '' THEN NULL ELSE (
    SELECT array_agg(replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_'))
    FROM unnest(regexp_split_to_array(jhg.sem_acento(left(trim(p_busca), 100)), '\s+')) w
    WHERE w <> ''
  ) END;
$$;

-- Todas as palavras aparecem no texto (em qualquer ordem)?
CREATE OR REPLACE FUNCTION jhg.casa_busca(p_texto TEXT, p_palavras TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_palavras IS NULL OR NOT EXISTS (
    SELECT 1 FROM unnest(p_palavras) w
    WHERE jhg.sem_acento(p_texto) NOT LIKE '%' || w || '%'
  );
$$;

REVOKE ALL ON FUNCTION jhg.sem_acento(TEXT), jhg.palavras_busca(TEXT), jhg.casa_busca(TEXT, TEXT[]) FROM PUBLIC;

-- Produtos ativos, com giro de vendas (só vendas fechadas).
-- tipo_item é sempre NORMAL: o Barber ERP não tem kit nem lote.
CREATE OR REPLACE VIEW jhg.vw_jhg_produtos AS
SELECT
  p.empresa_id,
  p.id::text                                    AS codigo,
  NULLIF(trim(p.sku), '')                       AS sku,
  p.nome                                        AS descricao,
  p.categoria,
  'NORMAL'::text                                AS tipo_item,
  p.unidade,
  p.estoque_atual                               AS saldo_disponivel,
  CASE WHEN COALESCE(cf.controla_estoque_minimo, true) THEN p.estoque_minimo END AS estoque_minimo,
  CASE WHEN COALESCE(cf.controla_estoque_minimo, true) THEN p.estoque_maximo END AS estoque_maximo,
  (COALESCE(cf.controla_estoque_minimo, true) AND p.estoque_atual <= p.estoque_minimo) AS abaixo_do_minimo,
  CASE WHEN COALESCE(cf.controla_estoque_minimo, true) AND p.estoque_atual <= p.estoque_minimo
       THEN GREATEST(COALESCE(p.estoque_maximo, p.estoque_minimo * 2) - p.estoque_atual, 1)
  END                                           AS sugestao_compra,
  p.preco_venda,
  p.preco_custo,
  COALESCE(v.vendidos_30d, 0)                   AS vendidos_30d,
  COALESCE(v.vendidos_90d, 0)                   AS vendidos_90d,
  v.ultima_venda,
  (CURRENT_DATE - v.ultima_venda)               AS dias_sem_venda,
  CASE WHEN v.ultima_venda IS NULL THEN true END AS nunca_vendido,
  NULL::text                                    AS observacao_extra
FROM public.produtos p
LEFT JOIN public.configuracoes cf ON cf.empresa_id = p.empresa_id
LEFT JOIN LATERAL (
  SELECT
    SUM(i.quantidade) FILTER (WHERE co.data >= CURRENT_DATE - 30) AS vendidos_30d,
    SUM(i.quantidade) FILTER (WHERE co.data >= CURRENT_DATE - 90) AS vendidos_90d,
    MAX(co.data)                                                  AS ultima_venda
  FROM public.itens_comanda i
  JOIN public.comandas co ON co.id = i.comanda_id
  WHERE i.tipo = 'produto' AND i.referencia_id = p.id AND co.status = 'fechada'
) v ON true
WHERE p.ativo;

-- Detalhes do produto. No Barber ERP não há LOTE nem COMPONENTE: o
-- detalhe que existe são as entradas de mercadoria (data e quantidade),
-- úteis para o comprador saber quando e quanto comprou da última vez.
CREATE OR REPLACE VIEW jhg.vw_jhg_produto_detalhes AS
SELECT
  m.empresa_id,
  m.produto_id::text                            AS codigo_pai,
  'ENTRADA'::text                               AS tipo_detalhe,
  left(m.id::text, 8)                           AS identificador,
  COALESCE(NULLIF(trim(m.motivo), ''), 'Entrada de mercadoria') AS descricao_detalhe,
  m.quantidade,
  (m.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS data,
  NULL::text                                    AS observacao_extra
FROM public.movimentacoes_estoque m
WHERE m.tipo = 'entrada';

-- Clientes com a situação do crediário (contas a receber em aberto).
-- O Barber ERP não tem limite de crédito por cliente: limite_disponivel
-- fica vazio (e sai do JSON).
CREATE OR REPLACE VIEW jhg.vw_jhg_clientes AS
SELECT
  c.empresa_id,
  c.id::text                                    AS codigo,
  c.nome,
  CASE
    WHEN COALESCE(r.vencido, 0) > 0  THEN 'EM_ATRASO'
    WHEN COALESCE(r.a_vencer, 0) > 0 THEN 'EM_DIA'
    ELSE 'SEM_PENDENCIAS'
  END                                           AS status_credito,
  NULL::numeric                                 AS limite_disponivel,
  COALESCE(r.vencido, 0)                        AS valor_vencido,
  COALESCE(r.a_vencer, 0)                       AS valor_a_vencer,
  COALESCE(r.titulos_vencidos, 0)               AS titulos_vencidos,
  r.vencimento_mais_antigo,
  (CURRENT_DATE - r.vencimento_mais_antigo)     AS dias_maior_atraso,
  r.proximo_vencimento,
  u.ultima_compra,
  NULL::text                                    AS observacao_extra
FROM public.clientes c
LEFT JOIN LATERAL (
  SELECT
    SUM(cr.valor - cr.valor_pago) FILTER (WHERE cr.data_vencimento <  CURRENT_DATE) AS vencido,
    SUM(cr.valor - cr.valor_pago) FILTER (WHERE cr.data_vencimento >= CURRENT_DATE) AS a_vencer,
    COUNT(*)                      FILTER (WHERE cr.data_vencimento <  CURRENT_DATE) AS titulos_vencidos,
    MIN(cr.data_vencimento)       FILTER (WHERE cr.data_vencimento <  CURRENT_DATE) AS vencimento_mais_antigo,
    MIN(cr.data_vencimento)       FILTER (WHERE cr.data_vencimento >= CURRENT_DATE) AS proximo_vencimento
  FROM public.contas_receber cr
  WHERE cr.cliente_id = c.id AND cr.status IN ('aberta', 'parcial')
) r ON true
LEFT JOIN LATERAL (
  SELECT MAX(co.data) AS ultima_compra
  FROM public.comandas co
  WHERE co.cliente_id = c.id AND co.status = 'fechada'
) u ON true
WHERE c.ativo OR COALESCE(r.vencido, 0) + COALESCE(r.a_vencer, 0) > 0;

REVOKE ALL ON jhg.vw_jhg_produtos, jhg.vw_jhg_produto_detalhes, jhg.vw_jhg_clientes FROM PUBLIC;

-- ── 2) Chaves de API ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ia_chaves (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id       UUID NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  nome             TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 60),
  prefixo          TEXT NOT NULL,
  hash             TEXT NOT NULL UNIQUE,
  ver_custo        BOOLEAN NOT NULL DEFAULT false,
  desconto_maximo  NUMERIC(5,2) CHECK (desconto_maximo BETWEEN 0 AND 100),
  criada_por       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ultimo_uso       TIMESTAMPTZ,
  revogada_em      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ia_chaves_empresa ON public.ia_chaves (empresa_id);

-- ── 3) Log das consultas ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ia_requisicoes (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_id  UUID NOT NULL REFERENCES public.empresas(id) ON DELETE CASCADE,
  chave_id    UUID REFERENCES public.ia_chaves(id) ON DELETE SET NULL,
  recurso     TEXT NOT NULL,
  status      INTEGER NOT NULL,
  resultados  INTEGER NOT NULL DEFAULT 0,
  duracao_ms  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ia_requisicoes_chave ON public.ia_requisicoes (chave_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ia_requisicoes_empresa ON public.ia_requisicoes (empresa_id, created_at);

-- Ninguém do app lê ou grava as duas tabelas direto: só pelas funções.
ALTER TABLE public.ia_chaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ia_requisicoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ia_chaves, public.ia_requisicoes FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.ia_chaves, public.ia_requisicoes FROM anon, authenticated';
  END IF;
END;
$$;

-- ── 4) Gestão das chaves (administrador da loja) ──────────────────
CREATE OR REPLACE FUNCTION public.criar_chave_ia(
  p_nome TEXT,
  p_ver_custo BOOLEAN DEFAULT false,
  p_desconto_maximo NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_empresa UUID := public.minha_empresa();
  v_chave TEXT;
  v_id UUID;
BEGIN
  IF v_empresa IS NULL OR public.meu_papel() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Só o administrador da loja cria chaves do Assistente de IA.';
  END IF;
  IF length(trim(COALESCE(p_nome, ''))) = 0 THEN
    RAISE EXCEPTION 'Dê um nome para a chave (ex.: ChatGPT do dono).';
  END IF;
  IF length(trim(p_nome)) > 60 THEN
    RAISE EXCEPTION 'O nome da chave pode ter no máximo 60 caracteres.';
  END IF;
  IF p_desconto_maximo IS NOT NULL AND (p_desconto_maximo < 0 OR p_desconto_maximo > 100) THEN
    RAISE EXCEPTION 'O desconto máximo deve ficar entre 0%% e 100%%.';
  END IF;
  IF (SELECT count(*) FROM public.ia_chaves WHERE empresa_id = v_empresa AND revogada_em IS NULL) >= 10 THEN
    RAISE EXCEPTION 'A loja já tem 10 chaves ativas. Revogue uma que não usa mais.';
  END IF;

  v_chave := 'jhg_' || encode(gen_random_bytes(24), 'hex');
  INSERT INTO public.ia_chaves (empresa_id, nome, prefixo, hash, ver_custo, desconto_maximo, criada_por)
  VALUES (v_empresa, trim(p_nome), left(v_chave, 12), encode(digest(v_chave, 'sha256'), 'hex'),
          COALESCE(p_ver_custo, false), p_desconto_maximo, auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'chave', v_chave);
END;
$$;

CREATE OR REPLACE FUNCTION public.revogar_chave_ia(p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_empresa UUID := public.minha_empresa();
BEGIN
  IF v_empresa IS NULL OR public.meu_papel() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Só o administrador da loja revoga chaves do Assistente de IA.';
  END IF;
  UPDATE public.ia_chaves SET revogada_em = NOW()
  WHERE id = p_id AND empresa_id = v_empresa AND revogada_em IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chave não encontrada ou já revogada.';
  END IF;
END;
$$;

-- Chaves da loja (sem o hash) e quantas consultas cada uma fez em 30 dias.
CREATE OR REPLACE FUNCTION public.listar_chaves_ia()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_empresa UUID := public.minha_empresa();
BEGIN
  IF v_empresa IS NULL OR public.meu_papel() IS DISTINCT FROM 'administrador' THEN
    RAISE EXCEPTION 'Só o administrador da loja vê as chaves do Assistente de IA.';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', k.id, 'nome', k.nome, 'prefixo', k.prefixo, 'ver_custo', k.ver_custo,
      'desconto_maximo', k.desconto_maximo, 'created_at', k.created_at,
      'ultimo_uso', k.ultimo_uso, 'revogada_em', k.revogada_em,
      'consultas_30d', (SELECT count(*) FROM public.ia_requisicoes r
                        WHERE r.chave_id = k.id AND r.created_at > NOW() - INTERVAL '30 days')
    ) ORDER BY k.revogada_em IS NOT NULL, k.created_at DESC)
    FROM public.ia_chaves k
    WHERE k.empresa_id = v_empresa
  ), '[]'::jsonb);
END;
$$;

-- ── 5) Motor da API (só a Edge Function, com o service_role) ───────
-- p_hash: SHA-256 (hex) da chave recebida. p_recurso: produtos,
-- produto_detalhes ou clientes. p_params: filtros da URL.
-- Devolve o corpo da resposta, com "status" (HTTP) dentro.
CREATE OR REPLACE FUNCTION public.ia_consultar(p_hash TEXT, p_recurso TEXT, p_params JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_limite CONSTANT INTEGER := 15;
  c_por_minuto CONSTANT INTEGER := 30;
  v_inicio TIMESTAMPTZ := clock_timestamp();
  v_chave public.ia_chaves%ROWTYPE;
  v_params JSONB := COALESCE(p_params, '{}'::jsonb);
  v_palavras TEXT[] := jhg.palavras_busca(v_params->>'busca');
  v_situacao TEXT := lower(COALESCE(NULLIF(trim(v_params->>'situacao'), ''), 'todos'));
  v_codigo TEXT := NULLIF(trim(v_params->>'codigo'), '');
  v_dias INTEGER := 60;
  v_ocultar TEXT[] := ARRAY['empresa_id'];
  v_total INTEGER := 0;
  v_itens JSONB := '[]'::jsonb;
  v_resp JSONB;
  v_status INTEGER := 200;
  v_produto JSONB;
BEGIN
  SELECT k.* INTO v_chave
  FROM public.ia_chaves k
  JOIN public.empresas e ON e.id = k.empresa_id
  WHERE k.hash = lower(p_hash) AND k.revogada_em IS NULL AND e.ativo;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 401,
      'erro', 'Chave de API inválida ou revogada.',
      'instrucao', 'Não tente de novo. Peça ao usuário para conferir a chave do Assistente de IA no Barber ERP.');
  END IF;

  -- Trava anti-loop: no máximo 30 consultas por minuto por chave.
  IF (SELECT count(*) FROM public.ia_requisicoes
      WHERE chave_id = v_chave.id AND created_at > NOW() - INTERVAL '1 minute') >= c_por_minuto THEN
    v_status := 429;
    v_resp := jsonb_build_object('status', 429,
      'erro', 'Muitas consultas seguidas.',
      'instrucao', 'Pare de consultar e responda ao usuário com o que já tem. Só consulte de novo daqui a 1 minuto.');
  END IF;

  IF v_resp IS NULL AND NOT v_chave.ver_custo THEN
    v_ocultar := v_ocultar || 'preco_custo'::text;
  END IF;

  IF v_resp IS NULL AND p_recurso = 'produtos' THEN
    IF v_situacao NOT IN ('todos', 'estoque_baixo', 'parado') THEN
      v_status := 400;
      v_resp := jsonb_build_object('status', 400,
        'erro', 'situacao inválida. Use todos, estoque_baixo ou parado.');
    ELSE
      IF COALESCE(v_params->>'dias_sem_venda', '') ~ '^\d{1,4}$' THEN
        v_dias := GREATEST((v_params->>'dias_sem_venda')::INTEGER, 1);
      END IF;

      SELECT COALESCE(max(s.total), 0), COALESCE(jsonb_agg(s.obj ORDER BY s.ordem), '[]'::jsonb)
      INTO v_total, v_itens
      FROM (
        SELECT
          row_number() OVER w AS ordem,
          count(*) OVER () AS total,
          jsonb_strip_nulls((to_jsonb(v) - v_ocultar) || jsonb_build_object(
            'preco_minimo', ROUND(v.preco_venda * (1 - v_chave.desconto_maximo / 100), 2))) AS obj
        FROM jhg.vw_jhg_produtos v
        WHERE v.empresa_id = v_chave.empresa_id
          AND (v_codigo IS NULL OR v.codigo = v_codigo OR v.sku = v_codigo)
          AND jhg.casa_busca(v.descricao || ' ' || COALESCE(v.sku, '') || ' ' || v.categoria, v_palavras)
          AND CASE v_situacao
                WHEN 'estoque_baixo' THEN v.abaixo_do_minimo
                WHEN 'parado' THEN v.saldo_disponivel > 0 AND (v.dias_sem_venda IS NULL OR v.dias_sem_venda >= v_dias)
                ELSE true
              END
        WINDOW w AS (ORDER BY
          CASE WHEN v_situacao = 'estoque_baixo' THEN v.saldo_disponivel - COALESCE(v.estoque_minimo, 0) END,
          CASE WHEN v_situacao = 'parado' THEN COALESCE(v.dias_sem_venda, 100000) END DESC,
          CASE WHEN v_situacao = 'parado' THEN v.saldo_disponivel END DESC,
          jhg.sem_acento(v.descricao), v.codigo)
        ORDER BY ordem
        LIMIT c_limite
      ) s;
    END IF;

  ELSIF v_resp IS NULL AND p_recurso = 'produto_detalhes' THEN
    SELECT COALESCE(max(s.total), 0), COALESCE(jsonb_agg(s.obj ORDER BY s.ordem), '[]'::jsonb)
    INTO v_total, v_itens
    FROM (
      SELECT row_number() OVER (ORDER BY jhg.sem_acento(v.descricao), v.codigo) AS ordem, count(*) OVER () AS total,
             jsonb_strip_nulls((to_jsonb(v) - v_ocultar) || jsonb_build_object(
               'preco_minimo', ROUND(v.preco_venda * (1 - v_chave.desconto_maximo / 100), 2))) AS obj
      FROM jhg.vw_jhg_produtos v
      WHERE v.empresa_id = v_chave.empresa_id AND v_codigo IS NOT NULL
        AND (v.codigo = v_codigo OR v.sku = v_codigo)
      ORDER BY ordem
      LIMIT c_limite
    ) s;

    IF v_total = 1 THEN
      v_produto := v_itens->0;
      SELECT COALESCE(jsonb_agg(d.obj ORDER BY d.data DESC, d.identificador), '[]'::jsonb)
      INTO v_itens
      FROM (
        SELECT dv.data, dv.identificador, jsonb_strip_nulls(to_jsonb(dv) - 'empresa_id' - 'codigo_pai') AS obj
        FROM jhg.vw_jhg_produto_detalhes dv
        WHERE dv.empresa_id = v_chave.empresa_id AND dv.codigo_pai = v_produto->>'codigo'
        ORDER BY dv.data DESC, dv.identificador
        LIMIT c_limite
      ) d;
      v_resp := jsonb_build_object('status', 200, 'produto', v_produto,
        'detalhes', v_itens, 'mostrando', jsonb_array_length(v_itens));
      IF jsonb_array_length(v_itens) = 0 THEN
        v_resp := v_resp || jsonb_build_object('instrucao', 'Este produto não tem entradas de mercadoria registradas. Não consulte de novo.');
      END IF;
    ELSIF v_total > 1 THEN
      v_resp := jsonb_build_object('status', 200, 'total_encontrado', v_total,
        'mostrando', jsonb_array_length(v_itens), 'itens', v_itens,
        'instrucao', 'Mais de um produto tem este código. Pergunte ao usuário qual deles e consulte de novo pelo campo codigo.');
    END IF;

  ELSIF v_resp IS NULL AND p_recurso = 'clientes' THEN
    IF v_situacao NOT IN ('todos', 'vencido', 'a_vencer') THEN
      v_status := 400;
      v_resp := jsonb_build_object('status', 400,
        'erro', 'situacao inválida. Use todos, vencido ou a_vencer.');
    ELSE
      SELECT COALESCE(max(s.total), 0), COALESCE(jsonb_agg(s.obj ORDER BY s.ordem), '[]'::jsonb)
      INTO v_total, v_itens
      FROM (
        SELECT
          row_number() OVER w AS ordem,
          count(*) OVER () AS total,
          jsonb_strip_nulls(to_jsonb(v) - v_ocultar) AS obj
        FROM jhg.vw_jhg_clientes v
        WHERE v.empresa_id = v_chave.empresa_id
          AND (v_codigo IS NULL OR v.codigo = v_codigo)
          AND jhg.casa_busca(v.nome, v_palavras)
          AND CASE v_situacao
                WHEN 'vencido' THEN v.valor_vencido > 0
                WHEN 'a_vencer' THEN v.valor_a_vencer > 0
                ELSE true
              END
        WINDOW w AS (ORDER BY
          CASE WHEN v_situacao = 'vencido' THEN v.valor_vencido END DESC,
          CASE WHEN v_situacao = 'a_vencer' THEN v.proximo_vencimento END,
          jhg.sem_acento(v.nome), v.codigo)
        ORDER BY ordem
        LIMIT c_limite
      ) s;
    END IF;

  ELSIF v_resp IS NULL THEN
    v_status := 404;
    v_resp := jsonb_build_object('status', 404, 'erro', 'Recurso desconhecido.');
  END IF;

  -- Resposta padrão das listas.
  IF v_resp IS NULL THEN
    v_resp := jsonb_build_object('status', 200, 'total_encontrado', v_total,
      'mostrando', jsonb_array_length(v_itens), 'itens', v_itens);
    IF v_total = 0 THEN
      v_resp := v_resp || jsonb_build_object('instrucao',
        'Nenhum resultado. Não tente sinônimos nem repita a consulta; peça outro termo ao usuário.');
    ELSIF v_total > c_limite THEN
      v_resp := v_resp || jsonb_build_object('instrucao', format(
        'Mostrando %s de %s. Se o que o usuário quer não está aqui, peça um termo mais específico em vez de repetir a consulta.',
        c_limite, v_total));
    END IF;
  END IF;

  INSERT INTO public.ia_requisicoes (empresa_id, chave_id, recurso, status, resultados, duracao_ms)
  VALUES (v_chave.empresa_id, v_chave.id, left(COALESCE(p_recurso, ''), 40), v_status,
          CASE WHEN v_status = 200 THEN GREATEST(v_total, 0) ELSE 0 END,
          (EXTRACT(EPOCH FROM clock_timestamp() - v_inicio) * 1000)::INTEGER);

  IF v_chave.ultimo_uso IS NULL OR v_chave.ultimo_uso < NOW() - INTERVAL '1 minute' THEN
    UPDATE public.ia_chaves SET ultimo_uso = NOW() WHERE id = v_chave.id;
  END IF;

  -- Limpeza de vez em quando: log de mais de 90 dias sai.
  IF random() < 0.02 THEN
    DELETE FROM public.ia_requisicoes
    WHERE empresa_id = v_chave.empresa_id AND created_at < NOW() - INTERVAL '90 days';
  END IF;

  RETURN v_resp;
END;
$$;

-- ── Quem chama o quê ──────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.criar_chave_ia(TEXT, BOOLEAN, NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revogar_chave_ia(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.listar_chaves_ia() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ia_consultar(TEXT, TEXT, JSONB) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.criar_chave_ia(TEXT, BOOLEAN, NUMERIC), public.revogar_chave_ia(UUID), public.listar_chaves_ia(), public.ia_consultar(TEXT, TEXT, JSONB) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.ia_consultar(TEXT, TEXT, JSONB) FROM authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.criar_chave_ia(TEXT, BOOLEAN, NUMERIC), public.revogar_chave_ia(UUID), public.listar_chaves_ia() TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.ia_consultar(TEXT, TEXT, JSONB) TO service_role';
  END IF;
END;
$$;
