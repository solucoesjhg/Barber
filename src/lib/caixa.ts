import { supabase } from './supabase'
import type { MovimentoCaixa, SessaoCaixa } from '../types'

/**
 * Números do caixa aberto. Na gaveta só fica o dinheiro: vendas em
 * dinheiro, entradas sem forma (suprimento, recebimentos) e todas as
 * saídas (sangria, pagamentos). Pix e cartão vão para a conta.
 */
export function resumoCaixa(sessao: SessaoCaixa | null, movimentos: MovimentoCaixa[]) {
  const inicial = Number(sessao?.valor_inicial ?? 0)
  const soma = (lista: MovimentoCaixa[]) => lista.reduce((s, m) => s + Number(m.valor), 0)
  const entradas = soma(movimentos.filter(m => m.tipo === 'entrada'))
  const saidas = soma(movimentos.filter(m => m.tipo === 'saida'))
  const entradaPorForma = (forma: string) => soma(movimentos.filter(m => m.tipo === 'entrada' && m.forma_pagamento === forma))
  const dinheiroGaveta = inicial
    + soma(movimentos.filter(m => m.tipo === 'entrada' && (!m.forma_pagamento || m.forma_pagamento === 'dinheiro')))
    - saidas
  return {
    inicial, entradas, saidas,
    saldoAtual: inicial + entradas - saidas,
    dinheiroGaveta,
    /** Vendas em dinheiro (sem suprimento e recebimentos). */
    vendasDinheiro: entradaPorForma('dinheiro'),
    foraDaGaveta: [
      { rotulo: 'Pix', valor: entradaPorForma('pix') },
      { rotulo: 'Cartão débito', valor: entradaPorForma('debito') },
      { rotulo: 'Cartão crédito', valor: entradaPorForma('credito') },
    ],
  }
}

/** O caixa aberto da loja (é um só) e os movimentos dele. */
export async function carregarCaixaAberto(): Promise<{ sessao: SessaoCaixa | null; movimentos: MovimentoCaixa[] }> {
  // Fecha o caixa que passou do horário de fechamento da loja.
  await supabase.rpc('fechar_caixas_no_horario')
  const { data: sess } = await supabase.from('sessoes_caixa').select('*')
    .eq('status', 'aberto').order('aberto_em').limit(1).maybeSingle()
  if (!sess) return { sessao: null, movimentos: [] }
  const { data: movs } = await supabase.from('movimentos_caixa').select('*')
    .eq('sessao_caixa_id', sess.id).order('created_at', { ascending: false })
  return { sessao: sess as SessaoCaixa, movimentos: (movs ?? []) as MovimentoCaixa[] }
}
