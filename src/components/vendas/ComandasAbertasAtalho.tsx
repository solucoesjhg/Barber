import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { ChevronRight, Plus, Receipt, Trash2, ArrowLeft, ShoppingCart } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { formatCurrency, formatDateTime } from '../../lib/utils'
import { intervaloMes, rotuloIntervalo, type Intervalo } from '../../lib/periodo'
import ModalDetalhe from '../ui/ModalDetalhe'
import FiltroPeriodo from '../ui/FiltroPeriodo'
import VendaDetalheModal from '../VendaDetalheModal'
import './comandas.css'

interface ItemResumo {
  nome: string
  tipo: 'servico' | 'produto'
  quantidade: number
  preco_unitario: number
  profissional?: { nome: string } | null
}

interface ComandaResumo {
  id: string
  status: 'aberta' | 'fechada' | 'cancelada'
  cliente_nome: string | null
  created_at: string
  total: number
  itens: ItemResumo[]
}

type Filtro = 'aberta' | 'fechada' | 'todas'

const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: 'aberta', rotulo: 'Abertas' }, { id: 'fechada', rotulo: 'Fechadas' }, { id: 'todas', rotulo: 'Todas' },
]

function haQuanto(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h}h${min % 60 ? ` ${min % 60}min` : ''}`
  const d = Math.floor(h / 24)
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`
}

const nomeCliente = (c: ComandaResumo) => c.cliente_nome && c.cliente_nome !== 'Balcão' ? c.cliente_nome : 'Balcão'
const totalItens = (c: ComandaResumo) => c.itens.reduce((s, i) => s + Number(i.preco_unitario) * i.quantidade, 0)
const resumoItens = (c: ComandaResumo) => c.itens.length
  ? c.itens.map(i => `${i.quantidade > 1 ? `${i.quantidade}× ` : ''}${i.nome}`).join(', ')
  : 'Sem itens'

/**
 * Atalho "Comandas" da Agenda: mostra quantas estão abertas e, ao clicar,
 * as comandas do período (abertas, fechadas ou todas). Clicar numa abre o
 * resumo dela: a aberta pode ser continuada/fechada ou excluída, a
 * fechada abre o card da venda. "Nova comanda" abre uma comanda vazia
 * (pode ser só produto, ou só o cliente e os itens depois).
 */
export default function ComandasAbertasAtalho() {
  const navigate = useNavigate()
  const [qtdAbertas, setQtdAbertas] = useState(0)
  const [aberto, setAberto] = useState(false)
  const [filtro, setFiltro] = useState<Filtro>('aberta')
  const [periodo, setPeriodo] = useState<Intervalo | null>(() => intervaloMes())
  const [lista, setLista] = useState<ComandaResumo[] | null>(null)
  const [resumo, setResumo] = useState<ComandaResumo | null>(null)
  const [vendaId, setVendaId] = useState<string | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const contarAbertas = useCallback(() => {
    supabase.from('comandas').select('id', { count: 'exact', head: true }).eq('status', 'aberta')
      .then(({ count, error }) => { if (!error) setQtdAbertas(count ?? 0) })
  }, [])

  useEffect(() => {
    contarAbertas()
    const id = window.setInterval(contarAbertas, 60 * 1000)
    return () => window.clearInterval(id)
  }, [contarAbertas])

  const carregar = useCallback(() => {
    let q = supabase.from('comandas')
      .select('id, status, cliente_nome, created_at, total, itens:itens_comanda(nome, tipo, quantidade, preco_unitario, profissional:profissionais(nome))')
      .order('created_at', { ascending: false }).limit(300)
    q = filtro === 'todas' ? q.neq('status', 'cancelada') : q.eq('status', filtro)
    if (periodo) q = q.gte('data', periodo.inicio).lte('data', periodo.fim)
    q.then(({ data, error }) => { if (!error) setLista((data ?? []) as unknown as ComandaResumo[]) })
  }, [filtro, periodo])

  useEffect(() => { if (aberto) carregar() }, [aberto, carregar])

  function abrirComanda(c: ComandaResumo) {
    if (c.status === 'aberta') setResumo(c)
    else setVendaId(c.id)
  }

  function continuar(c: ComandaResumo) {
    setResumo(null); setAberto(false)
    navigate(`/vendas?comanda=${c.id}`)
  }

  async function excluir(c: ComandaResumo) {
    if (excluindo) return
    if (!window.confirm(`Excluir a comanda aberta de ${nomeCliente(c)}? Os itens dela são descartados.`)) return
    setExcluindo(true)
    const { error } = await supabase.rpc('excluir_comanda_aberta', { p_comanda_id: c.id })
    setExcluindo(false)
    if (error) { window.alert(error.message); return }
    setResumo(null)
    setLista(prev => prev?.filter(x => x.id !== c.id) ?? prev)
    contarAbertas()
  }

  const qtd = lista?.length ?? 0
  const somaLista = (lista ?? []).reduce((s, c) => s + (c.status === 'aberta' ? totalItens(c) : Number(c.total)), 0)

  return (
    <>
      <button
        type="button" className="btn btn-secondary agenda-topo-btn"
        onClick={() => { setLista(null); setAberto(true); contarAbertas() }}
        title="Comandas do período (abertas e fechadas) e nova comanda"
      >
        <Receipt size={13} /> Comandas
        <span className={`comandas-qtd${qtdAbertas > 0 ? ' tem' : ''}`} title={`${qtdAbertas} aberta(s)`}>{qtdAbertas}</span>
      </button>

      <AnimatePresence>
        {aberto && !resumo && !vendaId && (
          <ModalDetalhe
            icone={<Receipt size={18} />}
            titulo="Comandas"
            subtitulo={<span>{rotuloIntervalo(periodo)} · {qtdAbertas} {qtdAbertas === 1 ? 'aberta' : 'abertas'} no total</span>}
            onClose={() => setAberto(false)}
            largura={680}
          >
            <div className="comandas-barra">
              <div className="pilulas" role="tablist" aria-label="Situação da comanda">
                {FILTROS.map(f => (
                  <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id}
                    className={`pilula${filtro === f.id ? ' ativa' : ''}`} onClick={() => setFiltro(f.id)}>
                    {f.rotulo}
                  </button>
                ))}
              </div>
              <FiltroPeriodo valor={periodo} onChange={setPeriodo} alinhar="esquerda" permitirTudo />
              <button type="button" className="btn btn-primary btn-sm comandas-nova"
                onClick={() => { setAberto(false); navigate('/vendas?nova=1') }}
                title="Abre uma comanda nova: pode ser só produto, ou só o cliente e os itens depois">
                <Plus size={13} /> Nova comanda
              </button>
            </div>

            {lista === null ? (
              <p className="comandas-vazio">Carregando...</p>
            ) : qtd === 0 ? (
              <p className="comandas-vazio">
                {filtro === 'aberta' ? 'Nenhuma comanda aberta no período.' : 'Nenhuma comanda no período.'}
              </p>
            ) : (
              <>
                <div className="comandas-lista">
                  {lista.map(c => (
                    <div key={c.id} className="comanda-linha-wrap">
                      <button type="button" className="comanda-linha" onClick={() => abrirComanda(c)}
                        title={c.status === 'aberta' ? 'Ver o resumo da comanda' : 'Ver a venda'}>
                        <span style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                          <span className="texto-cortado" style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px', fontWeight: 600, color: 'var(--c-fff)' }}>
                            <span className="texto-cortado">{nomeCliente(c)}</span>
                            {c.status === 'aberta'
                              ? <span className="badge badge-comanda-aberta">Aberta</span>
                              : <span className="badge badge-done">Fechada</span>}
                          </span>
                          <span className="subtexto texto-cortado" style={{ display: 'block' }}>
                            {resumoItens(c)} · {c.status === 'aberta' ? haQuanto(c.created_at) : formatDateTime(c.created_at)}
                          </span>
                        </span>
                        <strong className="valor-num" style={{ fontSize: '14px', color: 'var(--c-fff)', flexShrink: 0 }}>
                          {formatCurrency(c.status === 'aberta' ? totalItens(c) : Number(c.total))}
                        </strong>
                        <ChevronRight size={14} style={{ color: 'var(--t-55)', flexShrink: 0 }} />
                      </button>
                      {c.status === 'aberta' && (
                        <button type="button" className="btn btn-icon comanda-lixeira" onClick={() => excluir(c)} disabled={excluindo}
                          title="Excluir a comanda" aria-label={`Excluir a comanda de ${nomeCliente(c)}`}>
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="detalhe-total">
                  <span>{qtd} {qtd === 1 ? 'comanda' : 'comandas'}</span>
                  <strong>{formatCurrency(somaLista)}</strong>
                </div>
              </>
            )}
          </ModalDetalhe>
        )}
      </AnimatePresence>

      {/* Resumo da comanda aberta */}
      <AnimatePresence>
        {resumo && (
          <ModalDetalhe
            icone={<Receipt size={18} />}
            titulo={nomeCliente(resumo)}
            subtitulo={<><span className="badge badge-comanda-aberta">Aberta</span><span>desde {formatDateTime(resumo.created_at)}</span></>}
            onClose={() => setResumo(null)}
            largura={560}
            acoes={
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setResumo(null)}><ArrowLeft size={13} /> Voltar</button>
                <button type="button" className="btn btn-secondary" onClick={() => excluir(resumo)} disabled={excluindo}><Trash2 size={13} /> Excluir comanda</button>
                <button type="button" className="btn btn-primary" onClick={() => continuar(resumo)}><ShoppingCart size={13} /> Continuar / fechar</button>
              </>
            }
          >
            {resumo.itens.length === 0 ? (
              <p className="comandas-vazio">Comanda sem itens. Use "Continuar" para incluir serviços ou produtos.</p>
            ) : (
              <div className="comandas-lista">
                {resumo.itens.map((i, k) => (
                  <div key={k} className="comanda-linha" style={{ cursor: 'default' }}>
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span className="texto-cortado" style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--c-fff)' }}>{i.nome}</span>
                      <span className="subtexto texto-cortado" style={{ display: 'block' }}>
                        {i.tipo === 'servico' ? 'Serviço' : 'Produto'} · {i.quantidade}× {formatCurrency(Number(i.preco_unitario))}{i.profissional?.nome ? ` · ${i.profissional.nome}` : ''}
                      </span>
                    </span>
                    <span className="valor-num" style={{ fontSize: '13px', fontWeight: 600, color: 'var(--c-a3)' }}>{formatCurrency(Number(i.preco_unitario) * i.quantidade)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="detalhe-total">
              <span>Total</span>
              <strong>{formatCurrency(totalItens(resumo))}</strong>
            </div>
          </ModalDetalhe>
        )}
      </AnimatePresence>

      {/* Comanda fechada: card da venda */}
      <AnimatePresence>
        {vendaId && <VendaDetalheModal comandaId={vendaId} onClose={() => setVendaId(null)} />}
      </AnimatePresence>
    </>
  )
}
