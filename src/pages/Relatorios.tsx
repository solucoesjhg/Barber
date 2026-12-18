import { useState, useEffect, useCallback, useMemo, type ReactNode } from 'react'
import { useLoja } from '../hooks/useLoja'
import { useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import {
  ShoppingCart, Wallet, Percent, Users, Package, Scissors, Calendar, AlertTriangle, Printer, Lock,
  Receipt, TrendingUp, UserCheck, ChevronRight, CreditCard,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { COLUNAS_PRODUTO } from '../lib/produtos'
import { formatCurrency, formatDate, formatDateTime } from '../lib/utils'
import { intervaloMes, rotuloIntervalo, type Intervalo } from '../lib/periodo'
import { carregarNomesUsuarios } from '../lib/usuarios'
import { RELATORIOS } from '../lib/permissoes'
import { usePermissoes } from '../hooks/usePermissoes'
import { usePerfil } from '../hooks/usePerfil'
import { useAuth } from '../hooks/useAuth'
import FiltroPeriodo from '../components/ui/FiltroPeriodo'
import StatCard from '../components/ui/StatCard'
import VendaDetalheModal, { PAGAMENTO_LABEL } from '../components/VendaDetalheModal'
import VendasProfissionalModal, { type VendaDoProfissional } from '../components/relatorios/VendasProfissionalModal'
import LancamentoDetalheModal from '../components/LancamentoDetalheModal'
import { resumoCaixa } from '../lib/caixa'
import type { MovimentoCaixa, SessaoCaixa } from '../types'
import DetalheRelatorioModal, { type ColunaDetalhe, type LinhaDetalhe } from '../components/relatorios/DetalheRelatorioModal'
import type { RelatorioId } from '../types'

const ICONES: Record<RelatorioId, LucideIcon> = {
  vendas: ShoppingCart, caixa: Wallet, comissoes: Percent, clientes: Users,
  produtos: Package, profissionais: Scissors, agenda: Calendar,
}

const CATEGORIAS_PRODUTO: { id: string; label: string }[] = [
  { id: 'bebidas', label: 'Bebidas' }, { id: 'pomadas', label: 'Pomadas' },
  { id: 'petiscos', label: 'Petiscos' }, { id: 'outros', label: 'Outros' },
]
const STATUS_AGENDA: { id: string; label: string }[] = [
  { id: 'pendente', label: 'Pendente' }, { id: 'confirmado', label: 'Confirmado' },
  { id: 'em_atendimento', label: 'Em atendimento' }, { id: 'concluido', label: 'Concluído' },
  { id: 'cancelado', label: 'Cancelado' }, { id: 'nao_compareceu', label: 'Não compareceu' },
]
const MOVIMENTO_LABEL: Record<string, string> = {
  entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste', perda: 'Perda',
  devolucao: 'Devolução', venda: 'Venda', inventario: 'Inventário',
}

interface LinhaVal { nome: string; total: number; qtd: number }

function Titulo({ children }: { children: string }) {
  return <p style={{ fontSize: '11px', fontWeight: 600, color: 'var(--c-77)', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '24px 0 8px' }}>{children}</p>
}

/**
 * Tabela de relatório: as primeiras colunas (texto, padrão 1) são nomes,
 * as demais são números (alinhados à direita). total: linha de
 * totalização no fim. aoClicar: a linha vira clicável.
 */
function Tabela({ colunas, linhas, vazio, total, texto = 1, aoClicar, dica }: {
  colunas: string[]
  linhas: ReactNode[][]
  vazio: string
  total?: ReactNode[]
  texto?: number
  aoClicar?: (indice: number) => void
  dica?: string
}) {
  const grade = ['minmax(150px, 1fr)', texto > 1 && `repeat(${texto - 1}, minmax(100px, 1fr))`, `repeat(${colunas.length - texto}, minmax(78px, 130px))`].filter(Boolean).join(' ')
  const larguraMin = `${190 + (texto - 1) * 112 + (colunas.length - texto) * 90}px`
  const celula = (v: ReactNode, j: number, destaque: boolean) => (
    <span key={j} className={j >= texto ? 'valor-num' : 'texto-cortado'} style={{
      color: j === 0 || destaque ? 'var(--c-fff)' : 'var(--c-a3)', fontWeight: j === 0 || destaque ? 500 : 400,
      textAlign: j >= texto ? 'right' : 'left', minWidth: 0,
    }}>
      {j > 0 && colunas[j] && <b className="mobile-only-label">{colunas[j]}: </b>}{v}
    </span>
  )
  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div className="list-header" style={{
        display: 'grid', minWidth: larguraMin, gridTemplateColumns: grade, gap: '12px',
        padding: '10px 20px', borderBottom: '1px solid var(--c-22)',
        fontSize: '10px', fontWeight: 600, color: 'var(--t-44)', textTransform: 'uppercase', letterSpacing: '0.1em',
        background: 'var(--header-bg)',
      }}>
        {colunas.map((c, j) => <span key={c + j} style={{ textAlign: j >= texto ? 'right' : 'left' }}>{c}</span>)}
      </div>
      {linhas.length === 0 ? (
        <div style={{ padding: '36px', textAlign: 'center', color: 'var(--t-44)', fontSize: '13px' }}>{vazio}</div>
      ) : (
        <>
          {linhas.map((l, i) => (
            <div key={i} className={`list-row${aoClicar ? ' clicavel' : ''}`} onClick={aoClicar ? () => aoClicar(i) : undefined} title={aoClicar ? dica : undefined} style={{
              display: 'grid', minWidth: larguraMin, gridTemplateColumns: grade, gap: '12px',
              padding: '10px 20px', alignItems: 'center',
              borderBottom: i < linhas.length - 1 || total ? '1px solid var(--c-1a)' : 'none',
              fontSize: '13px',
            }}>
              {l.map((v, j) => celula(v, j, false))}
            </div>
          ))}
          {total && (
            <div className="list-row list-total" style={{
              display: 'grid', minWidth: larguraMin, gridTemplateColumns: grade, gap: '12px',
              padding: '11px 20px', alignItems: 'center', fontSize: '13px',
            }}>
              {total.map((v, j) => celula(v, j, true))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function Relatorios() {
  const { podeVerRelatorio, verVendasOutros, verCustoProdutos } = usePermissoes()
  const { controlaEstoqueMinimo } = useLoja()
  const { profissionalId: meuProfissional } = usePerfil()
  const { user } = useAuth()
  // Quem não vê as vendas dos outros vê só os próprios números (o banco já
  // limita as vendas; aqui também filtra itens/agenda/comissões do
  // profissional dele, já que uma venda pode ter itens de outros).
  const restrito = !verVendasOutros
  const abas = RELATORIOS.filter(r => podeVerRelatorio(r.id))

  // ?aba=caixa: o atalho da gaveta abre direto no fluxo de caixa.
  const [params] = useSearchParams()
  const [abaEscolhida, setAbaEscolhida] = useState<RelatorioId>(() => (RELATORIOS.find(r => r.id === params.get('aba'))?.id ?? 'vendas'))
  const aba = abas.some(a => a.id === abaEscolhida) ? abaEscolhida : abas[0]?.id
  const [periodo, setPeriodo] = useState<Intervalo>(() => intervaloMes())
  const { inicio, fim } = periodo
  const [loading, setLoading] = useState(true)

  const [itensVenda, setItensVenda] = useState<any[]>([])
  // Custo dos produtos (só para quem pode ver custo; vem pela RPC custos_produtos).
  const [custoProduto, setCustoProduto] = useState<Map<string, number>>(new Map())
  const [sessoesCaixa, setSessoesCaixa] = useState<any[]>([])
  const [nomesUsuarios, setNomesUsuarios] = useState<Record<string, string>>({})
  const [comissoesPeriodo, setComissoesPeriodo] = useState<any[]>([])
  const [clientes, setClientes] = useState<any[]>([])
  const [produtos, setProdutos] = useState<any[]>([])
  const [movimentacoes, setMovimentacoes] = useState<any[]>([])
  const [agendamentos, setAgendamentos] = useState<any[]>([])
  const [profissionais, setProfissionais] = useState<{ id: string; nome: string }[]>([])

  // Filtros específicos por aba
  const [filtroProfissionalId, setFiltroProfissionalId] = useState('')
  const [filtroFormaPagamento, setFiltroFormaPagamento] = useState('')
  const [filtroCategoria, setFiltroCategoria] = useState('')
  const [filtroStatusAgenda, setFiltroStatusAgenda] = useState('')
  const [buscaCliente, setBuscaCliente] = useState('')
  const [vendaAbertaId, setVendaAbertaId] = useState<string | null>(null)
  const [funcionarioAberto, setFuncionarioAberto] = useState<{ id: string; nome: string } | null>(null)
  // Adiantamentos (vales) do período, para o resumo do profissional.
  const [valesPeriodo, setValesPeriodo] = useState<{ profissional_id: string; valor: number; data: string }[]>([])
  // Detalhamento do relatório de vendas (botão nas tabelas).
  const [detalhe, setDetalhe] = useState<{ tipo: 'profissional' | 'produto' | 'forma'; chave: string; nome: string } | null>(null)

  const carregar = useCallback(async () => {
    setLoading(true)
    const inicioTS = `${inicio}T00:00:00`
    const fimTS = `${fim}T23:59:59`

    // custo_servico (custo do serviço informado na venda): sem a migração
    // dele, busca sem a coluna.
    const colunasItens = (comCusto: boolean) => `tipo, nome, referencia_id, preco_unitario, quantidade, profissional_id${comCusto ? ', custo_servico' : ''}, profissional:profissionais(nome), comanda:comandas!inner(id, data, status, forma_pagamento, parcelas, taxa_percentual, acrescimo, total, desconto, cliente_id, cliente_nome, pagamentos:comanda_pagamentos(forma, valor))`
    const buscarItens = (comCusto: boolean) => supabase.from('itens_comanda').select(colunasItens(comCusto))
      .eq('comanda.status', 'fechada').gte('comanda.data', inicio).lte('comanda.data', fim)

    const [
      itensFiltrados,
      { data: vales },
      { data: sessoes },
      { data: comissoes },
      { data: cli },
      { data: prod },
      { data: movs },
      { data: agend },
      { data: profs },
      nomes,
    ] = await Promise.all([
      buscarItens(true).then(async r => r.error ? buscarItens(false) : r),
      supabase.from('vales_profissional').select('profissional_id, valor, data').gte('data', inicio).lte('data', fim),
      supabase.from('sessoes_caixa').select('*').gte('aberto_em', inicioTS).lte('aberto_em', fimTS).order('aberto_em', { ascending: false }),
      supabase.from('comissoes').select('*, profissional:profissionais(nome), item:itens_comanda(nome, quantidade), comanda:comandas(id, data, cliente_nome, total, forma_pagamento, parcelas)').neq('status', 'cancelada').gte('created_at', inicioTS).lte('created_at', fimTS),
      supabase.from('clientes').select('*'),
      supabase.from('produtos').select(COLUNAS_PRODUTO),
      supabase.from('movimentacoes_estoque').select('*, produto:produtos(nome)').gte('created_at', inicioTS).lte('created_at', fimTS).order('created_at', { ascending: false }).limit(100),
      supabase.from('agendamentos').select('status, profissional_id, profissional:profissionais(nome), servico:servicos(nome)').gte('data_hora', inicioTS).lte('data_hora', fimTS),
      supabase.from('profissionais').select('id, nome').order('nome'),
      carregarNomesUsuarios(),
    ])

    // Se o filtro pela venda (comandas!inner) não for aceito, busca sem ele
    // e filtra aqui — o relatório nunca fica vazio por causa disso.
    let itens = itensFiltrados.data as unknown[] | null
    if (itensFiltrados.error) {
      const r = await supabase.from('itens_comanda')
        .select('tipo, nome, referencia_id, preco_unitario, quantidade, profissional_id, profissional:profissionais(nome), comanda:comandas(id, data, status, forma_pagamento, parcelas, taxa_percentual, acrescimo, cliente_id, cliente_nome)')
      itens = r.data as unknown[] | null
    }
    setValesPeriodo(((vales ?? []) as { profissional_id: string; valor: number; data: string }[]))
    setItensVenda(((itens ?? []) as any[]).filter((i: any) => i.comanda?.status === 'fechada' && i.comanda?.data >= inicio && i.comanda?.data <= fim))
    setSessoesCaixa((sessoes ?? []) as any[])
    setComissoesPeriodo((comissoes ?? []) as any[])
    setClientes((cli ?? []) as any[])
    setProdutos((prod ?? []) as any[])
    setMovimentacoes((movs ?? []) as any[])
    setAgendamentos((agend ?? []) as any[])
    setProfissionais((profs ?? []) as { id: string; nome: string }[])
    setNomesUsuarios(nomes)
    setLoading(false)
  }, [inicio, fim])

  useEffect(() => { carregar() }, [carregar])

  useEffect(() => {
    if (!verCustoProdutos) { setCustoProduto(new Map()); return }
    supabase.rpc('custos_produtos').then(({ data, error }) => {
      if (error) return
      setCustoProduto(new Map(((data ?? []) as { produto_id: string; preco_custo: number }[]).map(c => [c.produto_id, Number(c.preco_custo)])))
    })
  }, [verCustoProdutos])

  // ── Escopo: restrito vê só o que é dele ───────────────────
  const soMeu = restrito && !!meuProfissional
  const profFiltro = soMeu ? meuProfissional : filtroProfissionalId

  // ── Filtros aplicados ──────────────────────────────────────
  const itensVendaFiltrados = itensVenda.filter((i: any) =>
    (!profFiltro || i.profissional_id === profFiltro) &&
    (!filtroFormaPagamento || i.comanda?.forma_pagamento === filtroFormaPagamento
      || (i.comanda?.pagamentos ?? []).some((pg: any) => pg.forma === filtroFormaPagamento))
  )
  const comissoesFiltradas = comissoesPeriodo.filter((c: any) =>
    (restrito ? (c.profissional_id === meuProfissional && !!meuProfissional) || c.usuario_id === user?.id : true) &&
    (!filtroProfissionalId || restrito || c.profissional_id === filtroProfissionalId)
  )
  const produtosFiltrados = produtos.filter((p: any) => !filtroCategoria || p.categoria === filtroCategoria)
  const agendamentosFiltrados = agendamentos.filter((a: any) =>
    (!profFiltro || a.profissional_id === profFiltro) &&
    (!filtroStatusAgenda || a.status === filtroStatusAgenda)
  )
  const formasPagamentoDisponiveis = [...new Set(itensVenda.map((i: any) => i.comanda?.forma_pagamento).filter(Boolean))] as string[]
  const nomeForma = (f: string) => PAGAMENTO_LABEL[f] ?? f

  // ── Agregações de vendas ──────────────────────────────────
  const comandaMap = new Map<string, { id: string; data: string; total: number; taxa: number; forma_pagamento: string; cliente_nome: string; pagamentos: { forma: string; valor: number }[] }>()
  const porServico: Record<string, LinhaVal> = {}
  const porProduto: Record<string, LinhaVal> = {}
  // Por profissional: faturamento dos itens dele e atendimentos = vendas distintas em que atendeu.
  const porProfissional: Record<string, { nome: string; total: number; vendas: Set<string>; servicos: number; custo: number; taxa: number }> = {}
  // Valor de cada item na venda (com desconto, vale proporcionalmente
  // menos), a taxa da maquininha da parte dele e o custo do serviço.
  const valoresItem = (i: any) => {
    const totalVenda = Number(i.comanda?.total ?? 0)
    const descontoVenda = Number(i.comanda?.desconto ?? 0)
    const fator = descontoVenda > 0 && totalVenda + descontoVenda > 0 ? totalVenda / (totalVenda + descontoVenda) : 1
    const valor = Number(i.preco_unitario) * i.quantidade * fator
    // Taxa repassada ao cliente não custa nada para a loja.
    const taxa = Number(i.comanda?.acrescimo ?? 0) > 0 ? 0 : valor * Number(i.comanda?.taxa_percentual ?? 0) / 100
    // Custo: do serviço (informado na venda) ou do produto (preço de custo, igual ao CMV da DRE).
    const custoUnit = i.tipo === 'produto' ? (custoProduto.get(i.referencia_id) ?? 0) : Number(i.custo_servico ?? 0)
    const custo = custoUnit * i.quantidade
    return { valor, taxa, custo }
  }
  itensVendaFiltrados.forEach((i: any) => {
    const { valor, taxa, custo } = valoresItem(i)
    const cId = i.comanda?.id
    if (cId) {
      const ex = comandaMap.get(cId) ?? { id: cId, data: i.comanda.data, total: 0, taxa: 0, forma_pagamento: i.comanda.forma_pagamento ?? '—', cliente_nome: i.comanda.cliente_nome ?? 'Balcão', pagamentos: i.comanda.pagamentos ?? [] }
      ex.total += valor
      // Taxa da maquininha proporcional ao item (com filtro de profissional, só a parte dele).
      ex.taxa += taxa
      comandaMap.set(cId, ex)
    }
    const alvo = i.tipo === 'servico' ? porServico : porProduto
    if (!alvo[i.nome]) alvo[i.nome] = { nome: i.nome, total: 0, qtd: 0 }
    alvo[i.nome].total += valor
    alvo[i.nome].qtd += i.quantidade
    if (i.profissional_id) {
      const chave = i.profissional_id as string
      if (!porProfissional[chave]) porProfissional[chave] = { nome: i.profissional?.nome ?? '—', total: 0, vendas: new Set(), servicos: 0, custo: 0, taxa: 0 }
      porProfissional[chave].total += valor
      porProfissional[chave].custo += custo
      porProfissional[chave].taxa += taxa
      if (cId) porProfissional[chave].vendas.add(cId)
      if (i.tipo === 'servico') porProfissional[chave].servicos += i.quantidade
    }
  })
  const totalVendido = [...comandaMap.values()].reduce((s, c) => s + c.total, 0)
  const numVendas = comandaMap.size
  const totalTaxas = [...comandaMap.values()].reduce((s, c) => s + c.taxa, 0)
  const ticketMedio = numVendas > 0 ? totalVendido / numVendas : 0
  const porFormaPagamento: Record<string, LinhaVal> = {}
  const porCliente: Record<string, LinhaVal> = {}
  comandaMap.forEach(c => {
    // Venda paga em mais de uma forma: o total se divide entre elas.
    const partes = c.pagamentos.length > 1
      ? c.pagamentos.map(pg => ({ forma: pg.forma, peso: Number(pg.valor) }))
      : [{ forma: c.forma_pagamento, peso: 1 }]
    const somaPesos = partes.reduce((s, pt) => s + pt.peso, 0) || 1
    partes.forEach(pt => {
      if (!porFormaPagamento[pt.forma]) porFormaPagamento[pt.forma] = { nome: nomeForma(pt.forma), total: 0, qtd: 0 }
      porFormaPagamento[pt.forma].total += c.total * pt.peso / somaPesos
      porFormaPagamento[pt.forma].qtd += 1
    })
    if (!porCliente[c.cliente_nome]) porCliente[c.cliente_nome] = { nome: c.cliente_nome, total: 0, qtd: 0 }
    porCliente[c.cliente_nome].total += c.total
    porCliente[c.cliente_nome].qtd += 1
  })
  const ordenar = (rec: Record<string, LinhaVal>) => Object.values(rec).sort((a, b) => b.total - a.total)
  const soma = (l: LinhaVal[]) => ({ total: l.reduce((s, x) => s + x.total, 0), qtd: l.reduce((s, x) => s + x.qtd, 0) })


  // ── Clientes ─────────────────────────────────────────────
  const novosClientes = clientes.filter(c => c.created_at.slice(0, 10) >= inicio && c.created_at.slice(0, 10) <= fim).length
  const clientesAtivos = clientes.filter(c => c.ativo).length
  const clientesInativos = clientes.filter(c => !c.ativo).length
  const porClienteFiltrado = ordenar(porCliente).filter(c => c.nome.toLowerCase().includes(buscaCliente.toLowerCase()))

  // ── Produtos ─────────────────────────────────────────────
  const estoqueBaixo = controlaEstoqueMinimo ? produtosFiltrados.filter(p => p.estoque_atual <= p.estoque_minimo && p.ativo) : []
  const idsVendidos = new Set(itensVenda.filter((i: any) => i.tipo === 'produto').map((i: any) => i.referencia_id))
  const produtosSemVenda = produtosFiltrados.filter(p => p.ativo && !idsVendidos.has(p.id))
  const categoriaDoProduto = new Map(produtos.map((p: any) => [p.nome, p.categoria]))
  const vendidosFiltrados = ordenar(porProduto).filter(l => !filtroCategoria || categoriaDoProduto.get(l.nome) === filtroCategoria)

  // ── Funcionários (vendas + comissão de cada profissional) ─
  const comissaoPorProfissional: Record<string, number> = {}
  comissoesFiltradas.forEach((c: any) => {
    if (c.profissional_id) comissaoPorProfissional[c.profissional_id] = (comissaoPorProfissional[c.profissional_id] ?? 0) + Number(c.valor_comissao)
  })
  const idsFuncionarios = new Set([...Object.keys(porProfissional), ...Object.keys(comissaoPorProfissional)])
  const relatorioProfissionais = [...idsFuncionarios].map(id => {
    const v = porProfissional[id]
    const nome = v?.nome ?? profissionais.find(p => p.id === id)?.nome ?? '—'
    const atendimentos = v?.vendas.size ?? 0
    const faturamento = v?.total ?? 0
    return { id, nome, atendimentos, servicos: v?.servicos ?? 0, faturamento, comissao: comissaoPorProfissional[id] ?? 0, ticketMedio: atendimentos > 0 ? faturamento / atendimentos : 0 }
  })
    .filter(p => !profFiltro || p.id === profFiltro)
    .sort((a, b) => b.faturamento - a.faturamento)
  // Vendas que formam os números de um profissional (clique na linha).
  function vendasDoProfissional(id: string): VendaDoProfissional[] {
    const porVenda = new Map<string, VendaDoProfissional>()
    // Mesmos itens que somam a linha do relatório (com os mesmos filtros).
    itensVendaFiltrados.forEach((i: any) => {
      if (i.profissional_id !== id || !i.comanda?.id) return
      const v = porVenda.get(i.comanda.id) ?? {
        comandaId: i.comanda.id, data: i.comanda.data, cliente: i.comanda.cliente_nome || 'Balcão', itens: '', valor: 0, comissao: 0,
      }
      v.itens = [v.itens, i.quantidade > 1 ? `${i.nome} ×${i.quantidade}` : i.nome].filter(Boolean).join(', ')
      v.valor += i.preco_unitario * i.quantidade
      porVenda.set(i.comanda.id, v)
    })
    comissoesFiltradas.forEach((c: any) => {
      if (c.profissional_id !== id || !c.comanda_id) return
      const v = porVenda.get(c.comanda_id)
      if (v) v.comissao += Number(c.valor_comissao)
    })
    return [...porVenda.values()].sort((a, b) => b.data.localeCompare(a.data))
  }

  const totFunc = relatorioProfissionais.reduce((s, p) => ({
    atendimentos: s.atendimentos + p.atendimentos, servicos: s.servicos + p.servicos,
    faturamento: s.faturamento + p.faturamento, comissao: s.comissao + p.comissao,
  }), { atendimentos: 0, servicos: 0, faturamento: 0, comissao: 0 })

  // ── Agenda ───────────────────────────────────────────────
  const totalAgend = agendamentosFiltrados.length
  const concluidos = agendamentosFiltrados.filter((a: any) => a.status === 'concluido').length
  const cancelados = agendamentosFiltrados.filter((a: any) => a.status === 'cancelado').length
  const naoCompareceu = agendamentosFiltrados.filter((a: any) => a.status === 'nao_compareceu').length
  const finalizados = concluidos + cancelados + naoCompareceu
  const taxaComparecimento = finalizados > 0 ? (concluidos / finalizados) * 100 : 0
  const agendaPorProf: Record<string, { nome: string; total: number; concluidos: number; cancelados: number }> = {}
  agendamentosFiltrados.forEach((a: any) => {
    const nome = a.profissional?.nome ?? '—'
    if (!agendaPorProf[nome]) agendaPorProf[nome] = { nome, total: 0, concluidos: 0, cancelados: 0 }
    agendaPorProf[nome].total += 1
    if (a.status === 'concluido') agendaPorProf[nome].concluidos += 1
    if (a.status === 'cancelado' || a.status === 'nao_compareceu') agendaPorProf[nome].cancelados += 1
  })
  const linhasAgenda = Object.values(agendaPorProf).sort((a, b) => b.total - a.total)

  // ── Detalhamento do relatório de vendas ────────────────────
  // Resumo de cada venda ("Corte, Pomada ×2"), com todos os itens dela.
  const resumoDaComanda = new Map<string, string>()
  itensVenda.forEach((i: any) => {
    const id = i.comanda?.id
    if (!id) return
    const txt = i.quantidade > 1 ? `${i.nome} ×${i.quantidade}` : i.nome
    resumoDaComanda.set(id, [resumoDaComanda.get(id), txt].filter(Boolean).join(', '))
  })
  const porData = (a: any, b: any) => String(a.comanda?.data ?? a.data).localeCompare(String(b.comanda?.data ?? b.data))
  const moeda = (v: number) => formatCurrency(v)
  const ehCartao = (f: string) => f === 'credito' || f === 'debito'

  function montarDetalhe(d: NonNullable<typeof detalhe>): {
    icone: ReactNode; resumo: { rotulo: string; valor: string; destaque?: boolean }[]
    colunas: ColunaDetalhe[]; linhas: LinhaDetalhe[]; total?: string[]; vazio: string
  } {
    if (d.tipo === 'profissional') {
      const itens = itensVendaFiltrados.filter((i: any) => i.profissional_id === d.chave).sort(porData)
      let fat = 0, taxa = 0, custo = 0
      const linhas = itens.map((i: any) => {
        const v = valoresItem(i)
        fat += v.valor; taxa += v.taxa; custo += v.custo
        return {
          comandaId: i.comanda?.id,
          celulas: [
            // Sem custo/taxa fica zero (como no app que eles usavam).
            formatDate(i.comanda?.data), i.profissional?.nome ?? d.nome, i.comanda?.cliente_nome || 'Balcão', resumoDaComanda.get(i.comanda?.id) ?? '',
            i.quantidade > 1 ? `${i.nome} ×${i.quantidade}` : i.nome,
            moeda(Number(i.preco_unitario)), moeda(v.valor), moeda(v.taxa), moeda(v.custo),
          ],
        }
      })
      const comissao = comissoesFiltradas.filter((c: any) => c.profissional_id === d.chave).reduce((s: number, c: any) => s + Number(c.valor_comissao), 0)
      const adiantamento = valesPeriodo.filter(v => v.profissional_id === d.chave).reduce((s, v) => s + Number(v.valor), 0)
      return {
        icone: <Scissors size={18} />,
        resumo: [
          { rotulo: 'Atendimentos', valor: String(new Set(itens.map((i: any) => i.comanda?.id)).size) },
          { rotulo: 'Faturamento', valor: moeda(fat) },
          { rotulo: 'Taxa da máquina', valor: moeda(taxa) },
          { rotulo: 'Custo', valor: moeda(custo) },
          { rotulo: 'Comissão no período', valor: moeda(comissao) },
          { rotulo: 'Adiantamentos (vales)', valor: moeda(adiantamento) },
          { rotulo: 'Total a pagar', valor: moeda(comissao - adiantamento), destaque: true },
        ],
        colunas: [
          { titulo: 'Data' }, { titulo: 'Profissional' }, { titulo: 'Cliente' }, { titulo: 'Comanda' }, { titulo: 'Serviço' },
          { titulo: 'Valor unit.', numero: true }, { titulo: 'Valor cobrado', numero: true },
          { titulo: 'Taxa máquina', numero: true }, { titulo: 'Custo', numero: true },
        ],
        linhas,
        total: ['Total', '', '', '', '', '', moeda(fat), moeda(taxa), moeda(custo)],
        vazio: 'Nenhum atendimento no período.',
      }
    }
    if (d.tipo === 'produto') {
      const itens = itensVendaFiltrados.filter((i: any) => i.tipo === 'produto' && i.nome === d.chave).sort(porData)
      let qtd = 0, fat = 0, taxa = 0
      const linhas = itens.map((i: any) => {
        const v = valoresItem(i)
        qtd += i.quantidade; fat += v.valor; taxa += v.taxa
        return {
          comandaId: i.comanda?.id,
          celulas: [
            formatDate(i.comanda?.data), i.comanda?.cliente_nome || 'Balcão', resumoDaComanda.get(i.comanda?.id) ?? '',
            i.profissional?.nome ?? '—', String(i.quantidade), moeda(Number(i.preco_unitario)), moeda(v.valor), v.taxa > 0 ? moeda(v.taxa) : '—',
          ],
        }
      })
      return {
        icone: <Package size={18} />,
        resumo: [
          { rotulo: 'Vendidos (un.)', valor: String(qtd) },
          { rotulo: 'Total', valor: moeda(fat) },
          { rotulo: 'Taxa da máquina', valor: moeda(taxa) },
          { rotulo: 'Líquido', valor: moeda(fat - taxa), destaque: true },
        ],
        colunas: [
          { titulo: 'Data' }, { titulo: 'Cliente' }, { titulo: 'Comanda' }, { titulo: 'Profissional' },
          { titulo: 'Qtd', numero: true }, { titulo: 'Valor unit.', numero: true },
          { titulo: 'Valor cobrado', numero: true }, { titulo: 'Taxa máquina', numero: true },
        ],
        linhas,
        total: ['Total', '', '', '', String(qtd), '', moeda(fat), moeda(taxa)],
        vazio: 'Nenhuma venda deste produto no período.',
      }
    }
    // Forma de pagamento: a parte de cada venda paga nessa forma. Venda
    // dividida: a taxa fica só com a parte no cartão.
    const vendas = [...comandaMap.values()].sort(porData)
    let fat = 0, taxa = 0, n = 0
    const linhas: LinhaDetalhe[] = []
    vendas.forEach(c => {
      const partes = c.pagamentos.length > 1
        ? c.pagamentos.map(pg => ({ forma: pg.forma, peso: Number(pg.valor) }))
        : [{ forma: c.forma_pagamento, peso: 1 }]
      const parte = partes.filter(pt => pt.forma === d.chave)
      if (parte.length === 0) return
      const somaPesos = partes.reduce((s, pt) => s + pt.peso, 0) || 1
      const pesoCartao = partes.filter(pt => ehCartao(pt.forma)).reduce((s, pt) => s + pt.peso, 0)
      const peso = parte.reduce((s, pt) => s + pt.peso, 0)
      const valor = c.total * peso / somaPesos
      const tx = partes.length > 1 ? (ehCartao(d.chave) && pesoCartao > 0 ? c.taxa * peso / pesoCartao : 0) : c.taxa
      fat += valor; taxa += tx; n += 1
      linhas.push({
        comandaId: c.id,
        celulas: [
          formatDate(c.data), c.cliente_nome || 'Balcão', resumoDaComanda.get(c.id) ?? '',
          partes.length > 1 ? partes.map(pt => nomeForma(pt.forma)).join(' + ') : nomeForma(c.forma_pagamento),
          moeda(valor), tx > 0 ? moeda(tx) : '—',
        ],
      })
    })
    return {
      icone: <CreditCard size={18} />,
      resumo: [
        { rotulo: 'Vendas', valor: String(n) },
        { rotulo: 'Total', valor: moeda(fat) },
        { rotulo: 'Taxa da máquina', valor: moeda(taxa) },
        { rotulo: 'Líquido', valor: moeda(fat - taxa), destaque: true },
      ],
      colunas: [
        { titulo: 'Data' }, { titulo: 'Cliente' }, { titulo: 'Comanda' }, { titulo: 'Pagamento' },
        { titulo: 'Valor', numero: true }, { titulo: 'Taxa máquina', numero: true },
      ],
      linhas,
      total: ['Total', '', '', '', moeda(fat), moeda(taxa)],
      vazio: 'Nenhuma venda nessa forma de pagamento no período.',
    }
  }

  const botaoDetalhe = (rotulo: string, abrir: () => void) => (
    <button type="button" className="rel-botao-detalhe" onClick={e => { e.stopPropagation(); abrir() }}>
      {rotulo} <ChevronRight size={11} />
    </button>
  )

  const mostraFiltroProf = !restrito && (aba === 'vendas' || aba === 'profissionais' || aba === 'agenda')
  const tituloAba = useMemo(() => RELATORIOS.find(r => r.id === aba)?.label ?? '', [aba])

  if (abas.length === 0) {
    return (
      <div className="page" style={{ textAlign: 'center', paddingTop: '80px' }}>
        <Lock size={22} style={{ color: 'var(--t-55)', marginBottom: '14px' }} />
        <h2 style={{ fontSize: '18px', color: 'var(--c-fff)', marginBottom: '10px' }}>Nenhum relatório liberado</h2>
        <p style={{ fontSize: '13px', color: 'var(--c-a3)' }}>Peça ao gerente ou administrador para liberar os relatórios em Usuários → Permissões.</p>
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-header-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '24px', color: 'var(--c-fff)' }}>Relatórios</h1>
          <p style={{ fontSize: '13px', color: 'var(--t-55)', marginTop: '3px' }}>
            {tituloAba} · {rotuloIntervalo(periodo)}{soMeu ? ' · só os seus números' : restrito ? ' · só as vendas registradas por você' : ''}
          </p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <FiltroPeriodo valor={periodo} onChange={v => v && setPeriodo(v)} />
          <button className="btn btn-secondary btn-sm" onClick={() => window.print()} style={{ display: 'flex', alignItems: 'center', gap: '6px', minHeight: '36px' }}>
            <Printer size={13} /> Imprimir / PDF
          </button>
        </div>
      </div>

      <RelatoriosEstilos />

      <div className="no-print pilulas" role="tablist" style={{ marginBottom: '14px' }}>
        {abas.map(a => {
          const Icon = ICONES[a.id]
          return (
            <button
              key={a.id}
              role="tab"
              aria-selected={aba === a.id}
              className={`pilula${aba === a.id ? ' ativa' : ''}`}
              onClick={() => setAbaEscolhida(a.id)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <Icon size={12} /> {a.label}
            </button>
          )
        })}
      </div>

      {/* Filtros específicos da aba */}
      <div className="no-print barra-filtros">
        {mostraFiltroProf && (
          <select className="filtro-select" aria-label="Profissional" value={filtroProfissionalId} onChange={e => setFiltroProfissionalId(e.target.value)}>
            <option value="">Todos os profissionais</option>
            {profissionais.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        )}
        {aba === 'vendas' && (
          <select className="filtro-select" aria-label="Forma de pagamento" value={filtroFormaPagamento} onChange={e => setFiltroFormaPagamento(e.target.value)}>
            <option value="">Todas as formas de pagamento</option>
            {formasPagamentoDisponiveis.map(f => <option key={f} value={f}>{nomeForma(f)}</option>)}
          </select>
        )}
        {aba === 'clientes' && (
          <div className="filtro-busca">
            <Users size={13} />
            <input placeholder="Buscar cliente..." value={buscaCliente} onChange={e => setBuscaCliente(e.target.value)} />
          </div>
        )}
        {aba === 'produtos' && (
          <select className="filtro-select" aria-label="Categoria" value={filtroCategoria} onChange={e => setFiltroCategoria(e.target.value)}>
            <option value="">Todas as categorias</option>
            {CATEGORIAS_PRODUTO.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        )}
        {aba === 'agenda' && (
          <select className="filtro-select" aria-label="Status" value={filtroStatusAgenda} onChange={e => setFiltroStatusAgenda(e.target.value)}>
            <option value="">Todos os status</option>
            {STATUS_AGENDA.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        )}
      </div>

      {loading ? (
        <div className="card" style={{ padding: '56px', textAlign: 'center', color: 'var(--t-44)', fontSize: '13px' }}>Carregando...</div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div id="area-impressao" key={aba} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>

            {aba === 'vendas' && (() => {
              const formas = Object.entries(porFormaPagamento).map(([id, l]) => ({ id, ...l })).sort((a, b) => b.total - a.total)
              const profs = Object.entries(porProfissional).map(([id, p]) => ({ id, ...p })).sort((a, b) => b.total - a.total)
              const servs = ordenar(porServico)
              const prods = ordenar(porProduto)
              const clis = ordenar(porCliente)
              return (
                <>
                  <div className="stat-grid-auto">
                    <StatCard rotulo="Total vendido" icone={TrendingUp} valor={formatCurrency(totalVendido)} />
                    <StatCard rotulo="Vendas" icone={Receipt} valor={String(numVendas)} />
                    <StatCard rotulo="Taxas de cartão" icone={Wallet} valor={formatCurrency(totalTaxas)} sub={`Líquido ${formatCurrency(totalVendido - totalTaxas)}`} />
                    <StatCard rotulo="Ticket médio" icone={ShoppingCart} valor={formatCurrency(ticketMedio)} />
                    <StatCard rotulo="Serviços / Produtos" icone={Scissors} valor={`${soma(servs).qtd} / ${soma(prods).qtd}`} sub={`${formatCurrency(soma(servs).total)} · ${formatCurrency(soma(prods).total)}`} />
                  </div>
                  <Titulo>Por forma de pagamento</Titulo>
                  <Tabela colunas={['Forma', 'Vendas', 'Total', '']} vazio="Sem vendas no período."
                    linhas={formas.map(f => [f.nome, f.qtd, formatCurrency(f.total), botaoDetalhe('Detalhar', () => setDetalhe({ tipo: 'forma', chave: f.id, nome: f.nome }))])}
                    total={['Total', soma(formas).qtd, formatCurrency(soma(formas).total), '']}
                    aoClicar={i => setDetalhe({ tipo: 'forma', chave: formas[i].id, nome: formas[i].nome })}
                    dica="Ver as vendas nessa forma de pagamento" />
                  <Titulo>Por profissional</Titulo>
                  <Tabela colunas={['Profissional', 'Atendimentos', 'Faturamento', 'Custo', 'Taxa da máquina', '']} vazio="Sem vendas no período."
                    linhas={profs.map(p => [p.nome, p.vendas.size, formatCurrency(p.total), formatCurrency(p.custo), formatCurrency(p.taxa),
                      botaoDetalhe('Resumo', () => setDetalhe({ tipo: 'profissional', chave: p.id, nome: p.nome }))])}
                    total={['Total', profs.reduce((s, p) => s + p.vendas.size, 0), formatCurrency(profs.reduce((s, p) => s + p.total, 0)),
                      formatCurrency(profs.reduce((s, p) => s + p.custo, 0)), formatCurrency(profs.reduce((s, p) => s + p.taxa, 0)), '']}
                    aoClicar={i => setDetalhe({ tipo: 'profissional', chave: profs[i].id, nome: profs[i].nome })}
                    dica="Resumo do profissional: comissão, adiantamentos e atendimentos" />
                  <Titulo>Serviços</Titulo>
                  <Tabela colunas={['Serviço', 'Qtd', 'Total']} vazio="Sem serviços no período."
                    linhas={servs.map(f => [f.nome, f.qtd, formatCurrency(f.total)])}
                    total={['Total', soma(servs).qtd, formatCurrency(soma(servs).total)]} />
                  <Titulo>Produtos</Titulo>
                  <Tabela colunas={['Produto', 'Qtd', 'Total', '']} vazio="Sem produtos no período."
                    linhas={prods.map(f => [f.nome, f.qtd, formatCurrency(f.total), botaoDetalhe('Detalhar', () => setDetalhe({ tipo: 'produto', chave: f.nome, nome: f.nome }))])}
                    total={['Total', soma(prods).qtd, formatCurrency(soma(prods).total), '']}
                    aoClicar={i => setDetalhe({ tipo: 'produto', chave: prods[i].nome, nome: prods[i].nome })}
                    dica="Ver as vendas deste produto" />
                  <Titulo>Top 15 clientes</Titulo>
                  <Tabela colunas={['Cliente', 'Compras', 'Total gasto']} vazio="Sem vendas no período."
                    linhas={clis.slice(0, 15).map(f => [f.nome, f.qtd, formatCurrency(f.total)])}
                    total={[clis.length > 15 ? `Total (${clis.length} clientes)` : 'Total', soma(clis).qtd, formatCurrency(soma(clis).total)]} />
                </>
              )
            })()}

            {aba === 'caixa' && (
              <CaixaRelatorio sessoes={sessoesCaixa} nomesUsuarios={nomesUsuarios} onAbrirVenda={setVendaAbertaId} />
            )}

            {aba === 'clientes' && (
              <>
                <div className="stat-grid-auto">
                  <StatCard rotulo="Novos no período" icone={Users} valor={String(novosClientes)} />
                  <StatCard rotulo="Ativos" icone={UserCheck} valor={String(clientesAtivos)} />
                  <StatCard rotulo="Inativos" icone={Users} valor={String(clientesInativos)} />
                  <StatCard rotulo="Ticket médio" icone={ShoppingCart} valor={formatCurrency(ticketMedio)} />
                </div>
                <Titulo>Clientes que mais gastam no período</Titulo>
                <Tabela
                  colunas={['Cliente', 'Compras', 'Total gasto']}
                  vazio={buscaCliente ? 'Nenhum cliente encontrado.' : 'Sem vendas no período.'}
                  linhas={porClienteFiltrado.slice(0, 30).map(f => [f.nome, f.qtd, formatCurrency(f.total)])}
                  total={[porClienteFiltrado.length > 30 ? `Total (${porClienteFiltrado.length} clientes)` : 'Total', soma(porClienteFiltrado).qtd, formatCurrency(soma(porClienteFiltrado).total)]}
                />
              </>
            )}

            {aba === 'produtos' && (
              <>
                <div className="stat-grid-auto">
                  <StatCard rotulo="Vendidos (un.)" icone={Package} valor={String(soma(vendidosFiltrados).qtd)} sub={formatCurrency(soma(vendidosFiltrados).total)} />
                  {controlaEstoqueMinimo && <StatCard rotulo="Estoque baixo" icone={AlertTriangle} valor={String(estoqueBaixo.length)} />}
                  <StatCard rotulo="Sem venda no período" icone={Package} valor={String(produtosSemVenda.length)} />
                  <StatCard rotulo="Movimentações" icone={TrendingUp} valor={String(movimentacoes.length)} />
                </div>
                <Titulo>Mais vendidos</Titulo>
                <Tabela colunas={['Produto', 'Qtd', 'Total']} vazio="Sem vendas no período."
                  linhas={vendidosFiltrados.map(f => [f.nome, f.qtd, formatCurrency(f.total)])}
                  total={['Total', soma(vendidosFiltrados).qtd, formatCurrency(soma(vendidosFiltrados).total)]} />
                {controlaEstoqueMinimo && (
                  <>
                    <Titulo>Estoque baixo</Titulo>
                    <Tabela colunas={['Produto', 'Atual', 'Mínimo']} vazio="Nenhum produto abaixo do mínimo."
                      linhas={estoqueBaixo.map(p => [p.nome, p.estoque_atual, p.estoque_minimo])}
                      total={[`${estoqueBaixo.length} produtos`, estoqueBaixo.reduce((s, p) => s + Number(p.estoque_atual), 0), estoqueBaixo.reduce((s, p) => s + Number(p.estoque_minimo), 0)]} />
                  </>
                )}
                <Titulo>Sem venda no período</Titulo>
                <Tabela colunas={['Produto', 'Estoque atual']} vazio="Todos os produtos ativos venderam no período."
                  linhas={produtosSemVenda.map(p => [p.nome, p.estoque_atual])}
                  total={[`${produtosSemVenda.length} produtos`, produtosSemVenda.reduce((s, p) => s + Number(p.estoque_atual), 0)]} />
                <Titulo>Movimentações recentes</Titulo>
                <Tabela colunas={['Produto', 'Tipo', 'Qtd', 'Quando']} vazio="Nenhuma movimentação no período."
                  linhas={movimentacoes.slice(0, 20).map((m: any) => [m.produto?.nome ?? '—', m.referencia_tipo === 'cadastro' ? 'Estoque inicial' : MOVIMENTO_LABEL[m.tipo] ?? m.tipo, m.quantidade, formatDate(m.created_at)])} />
              </>
            )}

            {aba === 'profissionais' && (
              <>
                <div className="stat-grid-auto">
                  <StatCard rotulo="Faturamento" icone={TrendingUp} valor={formatCurrency(totFunc.faturamento)} />
                  <StatCard rotulo="Comissão" icone={Percent} valor={formatCurrency(totFunc.comissao)} />
                  <StatCard rotulo="Atendimentos" icone={UserCheck} valor={String(totFunc.atendimentos)} sub={`${totFunc.servicos} serviços`} />
                  <StatCard rotulo="Ticket médio" icone={Receipt} valor={formatCurrency(totFunc.atendimentos > 0 ? totFunc.faturamento / totFunc.atendimentos : 0)} />
                </div>
                <Tabela
                  colunas={['Profissional', 'Atendimentos', 'Serviços', 'Faturamento', 'Comissão', 'Ticket médio']}
                  vazio="Sem dados no período."
                  linhas={relatorioProfissionais.map(p => [p.nome, p.atendimentos, p.servicos, formatCurrency(p.faturamento), formatCurrency(p.comissao), formatCurrency(p.ticketMedio)])}
                  total={['Total', totFunc.atendimentos, totFunc.servicos, formatCurrency(totFunc.faturamento), formatCurrency(totFunc.comissao), formatCurrency(totFunc.atendimentos > 0 ? totFunc.faturamento / totFunc.atendimentos : 0)]}
                  aoClicar={i => setFuncionarioAberto({ id: relatorioProfissionais[i].id, nome: relatorioProfissionais[i].nome })}
                  dica="Ver as vendas deste profissional"
                />
              </>
            )}

            {aba === 'agenda' && (
              <>
                <div className="stat-grid-auto">
                  <StatCard rotulo="Agendamentos" icone={Calendar} valor={String(totalAgend)} />
                  <StatCard rotulo="Concluídos" icone={UserCheck} valor={String(concluidos)} />
                  <StatCard rotulo="Cancelados / Faltas" icone={AlertTriangle} valor={String(cancelados + naoCompareceu)} />
                  <StatCard rotulo="Comparecimento" icone={TrendingUp} valor={`${taxaComparecimento.toFixed(0)}%`} />
                </div>
                <Tabela
                  colunas={['Profissional', 'Total', 'Concluídos', 'Cancelados/Faltas']}
                  vazio="Sem agendamentos no período."
                  linhas={linhasAgenda.map(p => [p.nome, p.total, p.concluidos, p.cancelados])}
                  total={['Total', totalAgend, concluidos, cancelados + naoCompareceu]}
                />
              </>
            )}
          </motion.div>
        </AnimatePresence>
      )}

      <AnimatePresence>
        {funcionarioAberto && (
          <VendasProfissionalModal
            nome={funcionarioAberto.nome}
            periodo={rotuloIntervalo(periodo)}
            vendas={vendasDoProfissional(funcionarioAberto.id)}
            onAbrirVenda={setVendaAbertaId}
            onClose={() => setFuncionarioAberto(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {detalhe && (() => {
          const d = montarDetalhe(detalhe)
          return (
            <DetalheRelatorioModal
              icone={d.icone}
              titulo={detalhe.tipo === 'profissional' ? `Resumo · ${detalhe.nome}` : detalhe.nome}
              subtitulo={`${detalhe.tipo === 'produto' ? 'Produto · ' : detalhe.tipo === 'forma' ? 'Forma de pagamento · ' : ''}${rotuloIntervalo(periodo)}`}
              resumo={d.resumo} colunas={d.colunas} linhas={d.linhas} total={d.total} vazio={d.vazio}
              onAbrirVenda={setVendaAbertaId}
              onClose={() => setDetalhe(null)}
            />
          )
        })()}
      </AnimatePresence>

      <AnimatePresence>
        {vendaAbertaId && (
          <VendaDetalheModal
            comandaId={vendaAbertaId}
            destacarProfissionalId={funcionarioAberto?.id ?? (soMeu ? meuProfissional : null)}
            onClose={() => setVendaAbertaId(null)}
            onAlterado={carregar}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function RelatoriosEstilos() {
  return (
    <style>{`
      @media print {
        .no-print { display: none !important; }
        aside, header { display: none !important; }
        body * { visibility: hidden; }
        #area-impressao, #area-impressao * { visibility: visible; }
        #area-impressao { position: absolute; inset: 0; margin: 0; padding: 12px; }
      }
    `}</style>
  )
}

/* ── Caixa: sessões e fluxo de caixa ───────────────────────── */

const LANCAMENTO_CAIXA: Record<string, string> = {
  venda: 'Venda', sangria: 'Sangria', suprimento: 'Lançamento',
  conta_a_pagar: 'Conta paga', conta_a_receber: 'Conta recebida',
  vale: 'Vale', comissao: 'Comissão paga', entrada: 'Lançamento', saida: 'Saída',
}

interface LinhaFluxo {
  quando: string
  lancamento: string
  descricao: string
  forma: string
  entrada: number
  saida: number
  /** Dinheiro na gaveta depois desta linha. */
  gaveta: number
  quem: string
  movimento?: MovimentoCaixa
}

/**
 * Relatório de caixa: cada sessão com o que entrou por forma de pagamento
 * (dinheiro, Pix e cartão: antes só o dinheiro aparecia) e o fluxo de
 * caixa em ordem cronológica: abertura, vendas fechadas em qualquer forma,
 * lançamentos, sangrias, pagamentos e fechamento. Clicar numa venda abre o
 * resumo da comanda; nos demais, o detalhe do lançamento.
 */
function CaixaRelatorio({ sessoes, nomesUsuarios, onAbrirVenda }: {
  sessoes: SessaoCaixa[]
  nomesUsuarios: Record<string, string>
  onAbrirVenda: (comandaId: string) => void
}) {
  const [movimentos, setMovimentos] = useState<MovimentoCaixa[]>([])
  const [carregando, setCarregando] = useState(true)
  const [sessaoFiltro, setSessaoFiltro] = useState('')
  const [movimentoAberto, setMovimentoAberto] = useState<MovimentoCaixa | null>(null)
  const ids = sessoes.map(s => s.id).join(',')

  useEffect(() => {
    let ativo = true
    const lista = ids ? ids.split(',') : []
    if (lista.length === 0) { setMovimentos([]); setCarregando(false); return }
    setCarregando(true)
    supabase.from('movimentos_caixa').select('*').in('sessao_caixa_id', lista).order('created_at')
      .then(({ data }) => {
        if (!ativo) return
        setMovimentos((data ?? []) as MovimentoCaixa[])
        setCarregando(false)
      })
    return () => { ativo = false }
  }, [ids])

  useEffect(() => { if (sessaoFiltro && !sessoes.some(s => s.id === sessaoFiltro)) setSessaoFiltro('') }, [sessoes, sessaoFiltro])

  const nome = (id?: string | null) => (id ? nomesUsuarios[id] ?? '' : '')
  const movsDa = (id: string) => movimentos.filter(m => m.sessao_caixa_id === id)
  const resumos = sessoes.map(s => ({ s, r: resumoCaixa(s, movsDa(s.id)) }))
  const cartao = (r: ReturnType<typeof resumoCaixa>) => r.foraDaGaveta.filter(f => f.rotulo !== 'Pix').reduce((t, f) => t + f.valor, 0)
  const pix = (r: ReturnType<typeof resumoCaixa>) => r.foraDaGaveta.find(f => f.rotulo === 'Pix')?.valor ?? 0
  const esperado = (s: SessaoCaixa, r: ReturnType<typeof resumoCaixa>) => s.saldo_esperado != null ? Number(s.saldo_esperado) : r.dinheiroGaveta

  const tot = resumos.reduce((a, { s, r }) => ({
    inicial: a.inicial + r.inicial, dinheiro: a.dinheiro + r.vendasDinheiro, pix: a.pix + pix(r), cartao: a.cartao + cartao(r),
    saidas: a.saidas + r.saidas, esperado: a.esperado + esperado(s, r),
    contado: a.contado + Number(s.valor_informado ?? 0), diferenca: a.diferenca + Number(s.diferenca ?? 0),
  }), { inicial: 0, dinheiro: 0, pix: 0, cartao: 0, saidas: 0, esperado: 0, contado: 0, diferenca: 0 })
  const vendido = tot.dinheiro + tot.pix + tot.cartao

  // Fluxo: sessão a sessão, da mais antiga para a mais recente.
  const fluxo: LinhaFluxo[] = []
  for (const s of [...sessoes].sort((a, b) => a.aberto_em.localeCompare(b.aberto_em))) {
    if (sessaoFiltro && s.id !== sessaoFiltro) continue
    let gaveta = Number(s.valor_inicial ?? 0)
    fluxo.push({ quando: s.aberto_em, lancamento: 'Abertura', descricao: 'Troco inicial na gaveta', forma: 'Dinheiro', entrada: gaveta, saida: 0, gaveta, quem: nome(s.usuario_id) })
    for (const m of movsDa(s.id)) {
      const valor = Number(m.valor)
      const naGaveta = m.tipo === 'saida' || !m.forma_pagamento || m.forma_pagamento === 'dinheiro'
      if (naGaveta) gaveta += m.tipo === 'saida' ? -valor : valor
      fluxo.push({
        quando: m.created_at,
        lancamento: LANCAMENTO_CAIXA[m.categoria] ?? m.categoria,
        descricao: m.descricao,
        forma: m.forma_pagamento ? PAGAMENTO_LABEL[m.forma_pagamento] ?? m.forma_pagamento : 'Dinheiro',
        entrada: m.tipo === 'entrada' ? valor : 0,
        saida: m.tipo === 'saida' ? valor : 0,
        gaveta, quem: nome(m.usuario_id), movimento: m,
      })
    }
    if (s.status !== 'aberto' && s.fechado_em) {
      const dif = Number(s.diferenca ?? 0)
      fluxo.push({
        quando: s.fechado_em,
        lancamento: /automaticamente/i.test(s.observacao_fechamento ?? '') ? 'Fechamento (auto)' : 'Fechamento',
        descricao: `Contado ${formatCurrency(Number(s.valor_informado ?? 0))}${dif === 0 ? ', sem diferença' : `, diferença ${formatCurrency(dif)}`}`,
        forma: '', entrada: 0, saida: 0, gaveta: esperado(s, resumoCaixa(s, movsDa(s.id))), quem: '',
      })
    }
  }

  return (
    <>
      <div className="stat-grid-auto">
        <StatCard rotulo="Sessões" icone={Wallet} valor={String(sessoes.length)} />
        <StatCard rotulo="Vendas no caixa" icone={TrendingUp} valor={formatCurrency(vendido)}
          sub={`Dinheiro ${formatCurrency(tot.dinheiro)} · Pix ${formatCurrency(tot.pix)} · Cartão ${formatCurrency(tot.cartao)}`} />
        <StatCard rotulo="Saídas (sangrias e pagamentos)" icone={Receipt} valor={formatCurrency(tot.saidas)} />
        <StatCard rotulo="Soma das diferenças" icone={AlertTriangle} valor={formatCurrency(tot.diferenca)} />
      </div>
      {sessoes.some(s => Math.abs(s.diferenca ?? 0) > 0) && (
        <div className="aviso-info" style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <AlertTriangle size={13} /> Há sessões fechadas com diferença entre o dinheiro esperado na gaveta e o contado.
        </div>
      )}

      <Titulo>Sessões de caixa</Titulo>
      <Tabela
        colunas={['Aberto em', 'Operador', 'Inicial', 'Dinheiro', 'Pix', 'Cartão', 'Saídas', 'Esperado na gaveta', 'Contado', 'Diferença', 'Status']}
        texto={2}
        vazio="Nenhuma sessão de caixa no período."
        aoClicar={i => setSessaoFiltro(resumos[i].s.id === sessaoFiltro ? '' : resumos[i].s.id)}
        dica="Ver o fluxo só desta sessão"
        linhas={resumos.map(({ s, r }) => [
          `${s.id === sessaoFiltro ? '▸ ' : ''}${formatDateTime(s.aberto_em)}`,
          nome(s.usuario_id) || '—',
          formatCurrency(r.inicial),
          formatCurrency(r.vendasDinheiro),
          formatCurrency(pix(r)),
          formatCurrency(cartao(r)),
          formatCurrency(r.saidas),
          formatCurrency(esperado(s, r)),
          s.valor_informado != null ? formatCurrency(s.valor_informado) : '—',
          s.diferenca != null ? formatCurrency(s.diferenca) : '—',
          s.status === 'aberto' ? 'Aberto' : /automaticamente/i.test(s.observacao_fechamento ?? '') ? 'Fechado (auto)' : 'Fechado',
        ])}
        total={['Total', `${sessoes.length} sessões`, formatCurrency(tot.inicial), formatCurrency(tot.dinheiro), formatCurrency(tot.pix), formatCurrency(tot.cartao),
          formatCurrency(tot.saidas), formatCurrency(tot.esperado), formatCurrency(tot.contado), formatCurrency(tot.diferenca), '']}
      />

      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        <Titulo>{sessaoFiltro ? 'Fluxo de caixa · uma sessão' : 'Fluxo de caixa'}</Titulo>
        {sessoes.length > 1 && (
          <select className="filtro-select no-print" aria-label="Sessão de caixa" value={sessaoFiltro} onChange={e => setSessaoFiltro(e.target.value)} style={{ marginBottom: '8px' }}>
            <option value="">Todas as sessões do período</option>
            {sessoes.map(s => <option key={s.id} value={s.id}>{formatDateTime(s.aberto_em)}{nome(s.usuario_id) ? ` · ${nome(s.usuario_id)}` : ''}</option>)}
          </select>
        )}
      </div>
      {carregando ? (
        <div className="card" style={{ padding: '36px', textAlign: 'center', color: 'var(--t-44)', fontSize: '13px' }}>Carregando...</div>
      ) : (
        <Tabela
          colunas={['Data e hora', 'Lançamento', 'Descrição', 'Forma', 'Quem', 'Entrada', 'Saída', 'Na gaveta']}
          texto={5}
          vazio="Nenhum movimento de caixa no período."
          aoClicar={i => {
            const m = fluxo[i].movimento
            if (!m) return
            if (m.comanda_id) onAbrirVenda(m.comanda_id)
            else setMovimentoAberto(m)
          }}
          dica="Ver o resumo"
          linhas={fluxo.map(l => [
            formatDateTime(l.quando), l.lancamento, l.descricao, l.forma, l.quem || '—',
            l.entrada ? formatCurrency(l.entrada) : '',
            l.saida ? `−${formatCurrency(l.saida)}` : '',
            formatCurrency(l.gaveta),
          ])}
        />
      )}
      <p className="subtexto" style={{ marginTop: '8px' }}>
        "Na gaveta" conta só o dinheiro: Pix e cartão entram no caixa, mas vão para a conta, não para a gaveta. Taxas de cartão ficam no Financeiro.
      </p>

      <AnimatePresence>
        {movimentoAberto && <LancamentoDetalheModal movimento={movimentoAberto} onClose={() => setMovimentoAberto(null)} />}
      </AnimatePresence>
    </>
  )
}
