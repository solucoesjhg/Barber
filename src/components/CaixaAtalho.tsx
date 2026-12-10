import { useCallback, useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { ArrowDownToLine, ArrowUpFromLine, ChevronLeft, ExternalLink, Lock, Unlock, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { carregarCaixaAberto, resumoCaixa } from '../lib/caixa'
import { sugestaoAberturaCaixa, rotuloFechamento } from '../lib/aberturaCaixa'
import { confirmarSaldoSuficiente } from '../lib/contasFinanceiras'
import { formatCurrency, formatDateTime } from '../lib/utils'
import { usePermissoes } from '../hooks/usePermissoes'
import ModalDetalhe from './ui/ModalDetalhe'
import SeletorConta from './financeiro/SeletorConta'
import type { MovimentoCaixa, SessaoCaixa } from '../types'

type Passo = 'resumo' | 'abrir' | 'sangria' | 'suprimento' | 'fechar'

const TITULO: Record<Passo, string> = {
  resumo: 'Caixa',
  abrir: 'Abrir caixa',
  sangria: 'Sangria (retirada)',
  suprimento: 'Suprimento (aporte)',
  fechar: 'Fechar caixa',
}

/**
 * Atalho "Caixa" (a gaveta): de qualquer tela que o use, mostra o valor de
 * abertura, o dinheiro na gaveta e o que entrou por forma de pagamento, e
 * deixa fazer sangria, suprimento, abrir e fechar o caixa sem ir à tela
 * Caixa. As regras são as mesmas da tela (mesmas funções do banco).
 */
export default function CaixaAtalho() {
  const navigate = useNavigate()
  const { podeEditar: podeEditarTela } = usePermissoes()
  const podeEditar = podeEditarTela('caixa')
  const [sessao, setSessao] = useState<SessaoCaixa | null | undefined>(undefined)
  const [movimentos, setMovimentos] = useState<MovimentoCaixa[]>([])
  const [aberto, setAberto] = useState(false)
  const [passo, setPasso] = useState<Passo>('resumo')
  const [valor, setValor] = useState('')
  const [descricao, setDescricao] = useState('')
  const [contaPlano, setContaPlano] = useState('')
  const [dica, setDica] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const idValor = useId()
  const idDescricao = useId()

  const carregar = useCallback(async () => {
    const r = await carregarCaixaAberto()
    setSessao(r.sessao); setMovimentos(r.movimentos)
  }, [])

  useEffect(() => {
    carregar()
    const id = window.setInterval(carregar, 60 * 1000)
    return () => window.clearInterval(id)
  }, [carregar])

  const r = resumoCaixa(sessao ?? null, movimentos)

  function irPara(p: Passo) {
    setPasso(p); setErro(''); setValor(''); setDescricao(''); setContaPlano(''); setDica('')
    if (p === 'abrir') {
      sugestaoAberturaCaixa().then(s => {
        if (!s) return
        setValor(v => v === '' ? String(s.valor) : v)
        setDica(`Ficou na gaveta ${rotuloFechamento(s.fechadoEm)}: ${formatCurrency(s.valor)}`)
      })
    }
  }

  function abrirAtalho() {
    carregar(); setAviso(''); irPara('resumo'); setAberto(true)
  }

  const numero = () => Number(String(valor).replace(',', '.'))

  async function confirmar() {
    if (salvando || passo === 'resumo') return
    setErro('')
    if ((passo === 'sangria' || passo === 'suprimento') && !(numero() > 0)) { setErro('Informe um valor válido.'); return }
    setSalvando(true)
    let msg = ''
    if (passo === 'abrir') {
      const { error } = await supabase.rpc('abrir_caixa', { p_valor_inicial: numero() || 0 })
      if (error) msg = error.message
      else setAviso('Caixa aberto.')
    } else if (passo === 'sangria' || passo === 'suprimento') {
      if (passo === 'sangria' && !(await confirmarSaldoSuficiente(null, numero()))) { setSalvando(false); return }
      const { error } = await supabase.rpc('registrar_movimento_caixa', {
        p_tipo: passo === 'sangria' ? 'saida' : 'entrada',
        p_categoria: passo,
        p_descricao: descricao || (passo === 'sangria' ? 'Sangria' : 'Suprimento'),
        p_valor: numero(),
        ...(passo === 'sangria' && contaPlano ? { p_categoria_id: contaPlano } : {}),
      })
      if (error) msg = error.message
      else setAviso(`${passo === 'sangria' ? 'Sangria' : 'Suprimento'} de ${formatCurrency(numero())} lançado.`)
    } else if (passo === 'fechar' && sessao) {
      const { error } = await supabase.rpc('fechar_caixa', {
        p_sessao_id: sessao.id, p_valor_informado: numero() || 0, p_observacao: descricao || null,
      })
      if (error) msg = error.message
      else {
        const { data } = await supabase.from('sessoes_caixa').select('saldo_esperado, valor_informado, diferenca').eq('id', sessao.id).single()
        const dif = Number(data?.diferenca ?? 0)
        setAviso(`Caixa fechado. Esperado ${formatCurrency(Number(data?.saldo_esperado ?? 0))}, contado ${formatCurrency(Number(data?.valor_informado ?? 0))}${dif === 0 ? ', sem diferença.' : `, diferença de ${formatCurrency(dif)}.`}`)
      }
    }
    setSalvando(false)
    if (msg) { setErro(msg); return }
    await carregar()
    setPasso('resumo')
  }

  const status = sessao === undefined ? '' : sessao ? 'aberto' : 'fechado'

  return (
    <>
      <button
        type="button" className="btn btn-secondary agenda-topo-btn" onClick={abrirAtalho}
        title="Gaveta: dinheiro, sangria, suprimento e fechamento do caixa"
      >
        <Wallet size={13} /> Caixa
        {status && <span className={`caixa-status${sessao ? ' aberto' : ''}`}>{status}</span>}
      </button>

      <AnimatePresence>
        {aberto && (
          <ModalDetalhe
            icone={<Wallet size={18} />}
            titulo={TITULO[passo]}
            subtitulo={<span>{sessao
              ? `Aberto ${formatDateTime(sessao.aberto_em)}`
              : 'Nenhum caixa aberto'}</span>}
            onClose={() => setAberto(false)}
            onSalvar={passo === 'resumo' ? undefined : confirmar}
            largura={460}
            acoes={passo === 'resumo' ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setAberto(false); navigate('/caixa') }} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <ExternalLink size={13} /> Ver movimentos na tela Caixa
              </button>
            ) : undefined}
          >
            {aviso && passo === 'resumo' && <p className="aviso-info" role="status" style={{ marginBottom: '12px' }}>{aviso}</p>}

            {passo === 'resumo' && (sessao === undefined ? (
              <p style={{ fontSize: '13px', color: 'var(--t-55)', padding: '24px 0', textAlign: 'center' }}>Carregando...</p>
            ) : !sessao ? (
              <>
                <p style={{ fontSize: '13px', color: 'var(--t-55)', padding: '12px 0 16px' }}>
                  O caixa da loja está fechado. {podeEditar ? 'Abra para começar a registrar as vendas do dia.' : 'Peça a quem cuida do caixa para abrir.'}
                </p>
                {podeEditar && (
                  <button type="button" className="btn btn-primary btn-full" onClick={() => irPara('abrir')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                    <Unlock size={14} /> Abrir caixa
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="caixa-formas" style={{ marginTop: 0 }}>
                  <div className="caixa-forma">
                    <span>Valor de abertura</span>
                    <strong className="valor-num">{formatCurrency(r.inicial)}</strong>
                  </div>
                  <div className="caixa-forma destaque">
                    <span>Dinheiro na gaveta</span>
                    <strong className="valor-num">{formatCurrency(r.dinheiroGaveta)}</strong>
                  </div>
                </div>

                <p className="detalhe-rotulo" style={{ marginBottom: '6px' }}>Recebido neste caixa</p>
                <div className="caixa-atalho-formas">
                  {[{ rotulo: 'Dinheiro', valor: r.vendasDinheiro }, ...r.foraDaGaveta].map(f => (
                    <div key={f.rotulo}><span>{f.rotulo}</span><strong className="valor-num">{formatCurrency(f.valor)}</strong></div>
                  ))}
                  <div className="total"><span>Saídas (sangrias e pagamentos)</span><strong className="valor-num">−{formatCurrency(r.saidas)}</strong></div>
                </div>

                {podeEditar && (
                  <div className="caixa-atalho-acoes">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => irPara('sangria')}><ArrowUpFromLine size={13} /> Sangria</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => irPara('suprimento')}><ArrowDownToLine size={13} /> Suprimento</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => irPara('fechar')}><Lock size={13} /> Fechar caixa</button>
                  </div>
                )}
              </>
            ))}

            {passo !== 'resumo' && (
              <form onSubmit={e => { e.preventDefault(); confirmar() }} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {passo === 'fechar' && (
                  <div style={{ padding: '12px 14px', background: 'rgba(var(--ink),0.04)', borderRadius: '8px', fontSize: '13px', color: 'var(--c-a3)' }}>
                    Dinheiro esperado na gaveta: <strong style={{ color: 'var(--c-fff)' }}>{formatCurrency(r.dinheiroGaveta)}</strong>
                    <span style={{ display: 'block', fontSize: '11px', color: 'var(--t-66)', marginTop: '4px' }}>
                      Conte só o dinheiro. {r.foraDaGaveta.filter(f => f.valor > 0).map(f => `${f.rotulo}: ${formatCurrency(f.valor)}`).join(' · ') || 'Nada entrou em Pix ou cartão.'}
                    </span>
                  </div>
                )}
                <div className="field" style={{ marginBottom: 0 }}>
                  <label className="label" htmlFor={idValor}>
                    {passo === 'abrir' ? 'Valor inicial (troco)' : passo === 'fechar' ? 'Dinheiro contado na gaveta (R$)' : 'Valor (R$)'}
                  </label>
                  <input id={idValor} className="input" type="number" min={0} step={0.01} placeholder="0,00" autoFocus value={valor} onChange={e => setValor(e.target.value)} />
                  {passo === 'abrir' && dica && <span className="subtexto" style={{ display: 'block', marginTop: '4px' }}>{dica}</span>}
                </div>
                {passo !== 'abrir' && (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label" htmlFor={idDescricao}>{passo === 'fechar' ? 'Observação' : 'Descrição'}</label>
                    <input id={idDescricao} className="input" placeholder="opcional" value={descricao} onChange={e => setDescricao(e.target.value)} />
                  </div>
                )}
                {passo === 'sangria' && (
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label className="label">Pagou alguma conta? Se for só retirada, deixe em branco</label>
                    <SeletorConta tipo="saida" valor={contaPlano} onChange={setContaPlano} vazio="Opcional: digite a conta (ex.: Energia)" />
                  </div>
                )}
                {erro && <p role="alert" style={{ fontSize: '12px', color: 'var(--t-66)' }}>{erro}</p>}
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button type="button" className="btn btn-secondary" style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }} onClick={() => { setErro(''); setPasso('resumo') }}>
                    <ChevronLeft size={14} /> Voltar
                  </button>
                  <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={salvando}>
                    {salvando ? 'Salvando...' : 'Confirmar (F10)'}
                  </button>
                </div>
              </form>
            )}
          </ModalDetalhe>
        )}
      </AnimatePresence>
    </>
  )
}
