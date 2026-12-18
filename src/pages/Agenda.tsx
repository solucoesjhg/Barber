import { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ChevronLeft, ChevronRight, Plus, Check, CalendarDays, CalendarPlus, MessageCircle, Eye, EyeOff, Users,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatCurrency, initials } from '../lib/utils'
import { dataLocalISO } from '../lib/periodo'
import { usePermissoes } from '../hooks/usePermissoes'
import { useLoja } from '../hooks/useLoja'
import { usePerfil } from '../hooks/usePerfil'
import AgendamentoDetalheModal, { STATUS_AGENDA, comandaAbertaDoAgendamento, vendaDoAgendamento } from '../components/AgendamentoDetalheModal'
import VendaDetalheModal from '../components/VendaDetalheModal'
import VendaAgendamentoModal from '../components/VendaAgendamentoModal'
import ModalFormulario, { Campo, FormGrade } from '../components/ui/ModalFormulario'
import FiltroProfissional, { corDoProfissional } from '../components/agenda/FiltroProfissional'
import CampoBusca from '../components/ui/CampoBusca'
import ClienteBusca from '../components/vendas/ClienteBusca'
import LembretesModal from '../components/agenda/LembretesModal'
import ComandasAbertasAtalho from '../components/vendas/ComandasAbertasAtalho'
import CaixaAtalho from '../components/CaixaAtalho'
import type { Agendamento, AgendamentoStatus, Profissional, Servico } from '../types'

/* ── Types ──────────────────────────────────────────────── */
// Computador: só "Profissionais" (a mesma agenda pra todo mundo).
// Celular: "Semanal" (a semana de um profissional) e "Profissionais".
type ViewMode = 'semanal' | 'profissionais'

/* ── Constants ──────────────────────────────────────────── */
const STATUS_CFG = STATUS_AGENDA

function somarDias(d: Date, n: number): Date {
  const r = new Date(d)
  r.setDate(r.getDate() + n)
  return r
}

const FILTRO_PROF_KEY = 'barber-agenda-profissionais'
// Visão do celular, dias da visão Profissionais e "ocultar finalizados", lembrados no navegador.
const VISAO_KEY = 'barber-agenda-visao-celular'
const DIAS_KEY = 'barber-agenda-dias'
const OCULTAR_KEY = 'barber-agenda-ocultar-finalizados'
const FINALIZADOS = ['concluido', 'cancelado', 'nao_compareceu']
const lerStorage = (chave: string) => { try { return localStorage.getItem(chave) } catch { return null } }
const gravarStorage = (chave: string, valor: string) => { try { localStorage.setItem(chave, valor) } catch { /* sem storage */ } }
const SELECT_AGENDA = '*, cliente:clientes(*), profissional:profissionais(*), servico:servicos(*), vendas:comandas(id, status)'

// Grade das 8h à meia-noite.
const GRID_START = 8
const GRID_END = 24
const HOURS = Array.from({ length: GRID_END - GRID_START }, (_, i) => i + GRID_START)
const HOUR_H = 64 // px por hora na grade
const OPCOES_DIAS = [1, 4, 5, 6, 7]
/** Celular: dias lado a lado que ainda cabem na largura da tela. */
const OPCOES_DIAS_CELULAR = [1, 3, 5, 7]
const DIAS_CELULAR_KEY = 'barber-agenda-dias-celular'

const WEEK_DAYS_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const MONTH_NAMES = [
  'Janeiro','Fevereiro','Março','Abril','Maio','Junho',
  'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro',
]

/* ── Date helpers ───────────────────────────────────────── */
// Data local (toISOString usa UTC: depois das 21h "hoje" virava amanhã).
const toKey = (d: Date) => dataLocalISO(d)

function startOfWeekMon(d: Date): Date {
  const r = new Date(d)
  const dow = r.getDay()
  r.setDate(r.getDate() - (dow === 0 ? 6 : dow - 1))
  r.setHours(0, 0, 0, 0)
  return r
}

function getWeekDays(base: Date): Date[] {
  const mon = startOfWeekMon(base)
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon)
    d.setDate(mon.getDate() + i)
    return d
  })
}

const pad = (n: number) => String(n).padStart(2, '0')
const diaSemanaCurto = (d: Date) => WEEK_DAYS_SHORT[(d.getDay() + 6) % 7]
/** Duração do agendamento (a gravada nele; antigos sem ela usam a do serviço). */
const duracaoDe = (ag: Agendamento) => ag.duracao_minutos ?? ag.servico?.duracao_minutos ?? 30

/** Tela de celular (mesmo corte do CSS). */
function useCelular(): boolean {
  const consulta = '(max-width: 768px)'
  const [celular, setCelular] = useState(() => typeof window !== 'undefined' && window.matchMedia(consulta).matches)
  useEffect(() => {
    const mq = window.matchMedia(consulta)
    const mudou = () => setCelular(mq.matches)
    mq.addEventListener('change', mudou)
    return () => mq.removeEventListener('change', mudou)
  }, [])
  return celular
}

/* ── View toggle button ─────────────────────────────────── */
function ViewBtn({
  active, onClick, icon: Icon, label,
}: { active: boolean; onClick: () => void; icon: typeof Users; label: string }) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-pressed={active}
      className={`agenda-visao-btn${active ? ' ativo' : ''}`}
    >
      <Icon size={13} />
      {label}
    </button>
  )
}

/* ══════════════════════════════════════════════════════════
   GRADE DE HORÁRIOS — usada pela semana (uma coluna por dia) e
   pela visão por profissional (uma coluna por profissional e dia)
══════════════════════════════════════════════════════════ */
const PASSO_ARRASTO = 15 // minutos
const PASSO_NOVO = 30 // minutos: clicar no vazio marca no começo da meia hora
const DURACAO_MINIMA = 15

interface ColunaGrade {
  chave: string
  /** Dia da coluna (AAAA-MM-DD). */
  dia: string
  /** Coluna de um profissional: o novo agendamento e o arrasto vão para ele. */
  profissionalId?: string
  cabecalho: React.ReactNode
  onCabecalho?: () => void
  destaque?: boolean
  /** Primeira coluna de um grupo (linha mais forte à esquerda). */
  inicioGrupo?: boolean
}

/** Linha de cima que agrupa colunas (ex.: o nome do profissional sobre os dias dele). */
interface GrupoGrade {
  chave: string
  span: number
  conteudo: React.ReactNode
}

function GradeHorarios({ colunas, grupos, agendamentosDa, onAbrir, onRemarcar, onNovo, onRedimensionar, larguraColuna = 0, rolarAte, colunaInicial }: {
  colunas: ColunaGrade[]
  grupos?: GrupoGrade[]
  agendamentosDa: (c: ColunaGrade) => Agendamento[]
  onAbrir: (id: string) => void
  /** Arrastar o atendimento para outro horário (e, por profissional, para outro profissional). */
  onRemarcar?: (id: string, dataHora: string, profissionalId?: string) => void
  /** Clique no horário vazio: novo agendamento nesse dia/hora (e profissional). */
  onNovo?: (dia: string, hora: string, profissionalId?: string) => void
  /** Puxar a borda de baixo do atendimento: nova duração (minutos). */
  onRedimensionar?: (id: string, minutos: number) => void
  /** Largura mínima de cada coluna (px); 0 = divide o espaço. */
  larguraColuna?: number
  /** Ao abrir, rola até essa hora (ex.: a hora atual). */
  rolarAte?: number
  /** Ao abrir, rola de lado até essa coluna (ex.: o dia de hoje na Semanal do celular). */
  colunaInicial?: string
}) {
  // Arrastar para remarcar: guarda o atendimento arrastado e onde ele
  // foi pego (para o topo do card cair onde o mouse está) e o destino.
  const [arrasto, setArrasto] = useState<{ id: string; pegaY: number; altura: number } | null>(null)
  const [destino, setDestino] = useState<{ chave: string; minutos: number } | null>(null)
  // Horário vazio sob o mouse (o "+ 14:30" que aparece antes de clicar).
  const [sobre, setSobre] = useState<{ chave: string; minutos: number } | null>(null)
  // Puxando a borda de baixo: duração nova enquanto arrasta.
  const [redim, setRedim] = useState<{ id: string; minutos: number } | null>(null)
  const redimRef = useRef<{ id: string; y0: number; base: number; maximo: number; minutos: number } | null>(null)
  // Logo depois de soltar a borda, o clique não abre o card.
  const fimRedimRef = useRef(0)
  const rolagemRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = rolagemRef.current
    if (!el) return
    if (rolarAte != null) {
      // Fora do horário comercial (de madrugada ou à noite) abre no começo do dia,
      // e não numa grade vazia das 20h.
      const alvo = rolarAte < GRID_START + 1 || rolarAte >= 20 ? GRID_START + 1 : rolarAte
      el.scrollTop = Math.max(0, (alvo - GRID_START - 1) * HOUR_H)
    }
    if (colunaInicial && larguraColuna > 0) {
      const i = colunas.findIndex(c => c.chave === colunaInicial)
      if (i > 0) el.scrollLeft = Math.max(0, i * larguraColuna - 8)
    }
    // Só ao abrir a grade.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function minutosNaColuna(e: React.MouseEvent<HTMLDivElement>, desconto = 0, passo = PASSO_ARRASTO, arredondar = Math.round): number {
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top - desconto
    const minutos = arredondar(((y / HOUR_H) * 60) / passo) * passo
    return Math.min(Math.max(minutos, 0), HOURS.length * 60 - passo)
  }

  const horaDe = (minutos: number) => `${pad(GRID_START + Math.floor(minutos / 60))}:${pad(minutos % 60)}`

  function soltar(e: React.DragEvent<HTMLDivElement>, c: ColunaGrade) {
    e.preventDefault()
    if (!arrasto || !onRemarcar) return
    const total = GRID_START * 60 + minutosNaColuna(e, arrasto.pegaY)
    const ag = agendamentosDa(c).find(a => a.id === arrasto.id) ?? null
    const novo = `${c.dia}T${pad(Math.floor(total / 60))}:${pad(total % 60)}:00`
    const id = arrasto.id
    setArrasto(null); setDestino(null)
    const mesmoLugar = ag && ag.data_hora.startsWith(c.dia) && timeToPx(ag.data_hora) === ((total / 60) - GRID_START) * HOUR_H
    if (!mesmoLugar) onRemarcar(id, novo, c.profissionalId)
  }

  function minutosDoDia(iso: string): number {
    const d = new Date(iso)
    return d.getHours() * 60 + d.getMinutes()
  }

  // Convert time to px offset from top of grid
  function timeToPx(iso: string): number {
    return ((minutosDoDia(iso) / 60) - GRID_START) * HOUR_H
  }

  function durationToPx(mins: number): number {
    return Math.max((mins / 60) * HOUR_H, 28)
  }

  // Borda de baixo: arrasta com o mouse ou o dedo, de 15 em 15 minutos.
  function comecarRedim(e: React.PointerEvent<HTMLDivElement>, ag: Agendamento) {
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const base = duracaoDe(ag)
    redimRef.current = { id: ag.id, y0: e.clientY, base, maximo: GRID_END * 60 - minutosDoDia(ag.data_hora), minutos: base }
    setSobre(null)
    setRedim({ id: ag.id, minutos: base })
  }
  function moverRedim(e: React.PointerEvent<HTMLDivElement>) {
    const r = redimRef.current
    if (!r) return
    const delta = ((e.clientY - r.y0) / HOUR_H) * 60
    const minutos = Math.min(Math.max(Math.round((r.base + delta) / PASSO_ARRASTO) * PASSO_ARRASTO, DURACAO_MINIMA), Math.max(r.maximo, DURACAO_MINIMA))
    if (minutos !== r.minutos) { r.minutos = minutos; setRedim({ id: r.id, minutos }) }
  }
  function soltarRedim() {
    const r = redimRef.current
    redimRef.current = null
    setRedim(null)
    fimRedimRef.current = Date.now()
    if (r && r.minutos !== r.base && onRedimensionar) onRedimensionar(r.id, r.minutos)
  }

  const colunasCss = larguraColuna > 0 ? `52px repeat(${colunas.length}, minmax(${larguraColuna}px, 1fr))` : `52px repeat(${colunas.length}, minmax(0, 1fr))`
  const larguraMinima = larguraColuna > 0 ? 52 + colunas.length * larguraColuna : undefined

  return (
    <div className="card agenda-grade-card">
      {/* Uma só rolagem nos dois sentidos: a barra de baixo leva a agenda
          para o lado; cabeçalho e coluna das horas ficam presos. */}
      <div ref={rolagemRef} className="agenda-grade-rolagem">
      <div style={larguraMinima ? { minWidth: `${larguraMinima}px` } : undefined}>
        <div className="agenda-grade-topo">
          {grupos && grupos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: colunasCss, borderBottom: '1px solid var(--c-1a)' }}>
              <div className="agenda-grade-canto" />
              {grupos.map(g => (
                <div key={g.chave} className="agenda-grade-grupo" style={{ gridColumn: `span ${g.span}` }}>{g.conteudo}</div>
              ))}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: colunasCss, borderBottom: '1px solid var(--c-22)' }}>
            <div className="agenda-grade-canto" />
            {colunas.map(c => (
              <div
                key={c.chave}
                onClick={c.onCabecalho}
                className={`agenda-grade-cabecalho${c.onCabecalho ? ' clicavel' : ''}${c.inicioGrupo ? ' inicio-grupo' : ''}`}
              >
                {c.cabecalho}
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: colunasCss, position: 'relative' }}>
          {/* Coluna das horas (presa à esquerda) */}
          <div className="agenda-grade-horas">
            {HOURS.map(h => (
              <div key={h} style={{
                height: `${HOUR_H}px`, display: 'flex', alignItems: 'flex-start',
                justifyContent: 'flex-end', padding: '4px 8px 0 0',
                borderBottom: '1px solid var(--c-1a)',
              }}>
                <span style={{ fontSize: '10px', color: 'var(--c-3a)', fontVariantNumeric: 'tabular-nums' }}>
                  {pad(h)}:00
                </span>
              </div>
            ))}
          </div>

          {colunas.map(c => {
            const ags = agendamentosDa(c)
            const sobreAqui = !arrasto && !redim && onNovo && sobre?.chave === c.chave ? sobre : null
            return (
              <div
                key={c.chave}
                className={onNovo ? 'grade-coluna-livre' : undefined}
                onDragOver={arrasto ? e => {
                  e.preventDefault()
                  const minutos = minutosNaColuna(e, arrasto.pegaY)
                  if (destino?.chave !== c.chave || destino.minutos !== minutos) setDestino({ chave: c.chave, minutos })
                } : undefined}
                onDrop={arrasto ? e => soltar(e, c) : undefined}
                onMouseMove={onNovo && !arrasto && !redim ? e => {
                  // Só no vazio: em cima de um atendimento, o "+" some.
                  if ((e.target as HTMLElement).closest('.grade-ag')) { if (sobre) setSobre(null); return }
                  const minutos = minutosNaColuna(e, 0, PASSO_NOVO, Math.floor)
                  if (sobre?.chave !== c.chave || sobre.minutos !== minutos) setSobre({ chave: c.chave, minutos })
                } : undefined}
                onMouseLeave={onNovo ? () => setSobre(null) : undefined}
                onClick={onNovo ? e => {
                  if ((e.target as HTMLElement).closest('.grade-ag')) return
                  if (Date.now() - fimRedimRef.current < 300) return
                  onNovo(c.dia, horaDe(minutosNaColuna(e, 0, PASSO_NOVO, Math.floor)), c.profissionalId)
                } : undefined}
                style={{
                  borderLeft: c.inicioGrupo ? '2px solid var(--c-2a)' : '1px solid var(--c-1a)',
                  position: 'relative',
                  minWidth: 0,
                  cursor: onNovo ? 'pointer' : undefined,
                  background: destino?.chave === c.chave ? 'rgba(var(--ink),0.04)' : c.destaque ? 'rgba(var(--ink),0.015)' : 'transparent',
                }}
              >
                {/* Onde o atendimento arrastado vai cair */}
                {arrasto && destino?.chave === c.chave && (
                  <div className="agenda-destino" style={{ top: `${(destino.minutos / 60) * HOUR_H}px`, height: `${arrasto.altura}px` }}>
                    {horaDe(destino.minutos)}
                  </div>
                )}
                {/* Horário vazio sob o mouse */}
                {sobreAqui && (
                  <div className="grade-novo" style={{ top: `${(sobreAqui.minutos / 60) * HOUR_H}px`, height: `${(PASSO_NOVO / 60) * HOUR_H}px` }}>
                    <Plus size={11} /> {horaDe(sobreAqui.minutos)}
                  </div>
                )}
                {/* Hour lines */}
                {HOURS.map(h => (
                  <div key={h} style={{ height: `${HOUR_H}px`, borderBottom: '1px solid var(--c-1a)' }} />
                ))}

                {/* Appointments */}
                {ags.map(ag => {
                  const top  = timeToPx(ag.data_hora)
                  const redimAqui = redim?.id === ag.id
                  const duracao = redimAqui ? redim.minutos : duracaoDe(ag)
                  const h    = durationToPx(duracao)
                  const cfg  = STATUS_CFG[ag.status]
                  const ativo = ag.status === 'pendente' || ag.status === 'confirmado' || ag.status === 'em_atendimento'
                  const arrastavel = !!onRemarcar && (ag.status === 'pendente' || ag.status === 'confirmado') && !redim
                  const esticavel = !!onRedimensionar && ativo
                  const mostrarProf = !c.profissionalId && !!ag.profissional
                  const comandaAberta = !vendaDoAgendamento(ag) && !!comandaAbertaDoAgendamento(ag)
                  const inicioTxt = new Date(ag.data_hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
                  const fimMin = minutosDoDia(ag.data_hora) + duracao
                  const fimTxt = `${pad(Math.floor(fimMin / 60) % 24)}:${pad(fimMin % 60)}`
                  return (
                    <div
                      key={ag.id}
                      className={`grade-ag${redimAqui ? ' redimensionando' : ''}`}
                      draggable={arrastavel}
                      onDragStart={arrastavel ? e => {
                        if (redimRef.current) { e.preventDefault(); return }
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', ag.id)
                        setSobre(null)
                        setArrasto({ id: ag.id, pegaY: e.clientY - e.currentTarget.getBoundingClientRect().top, altura: h })
                      } : undefined}
                      onDragEnd={() => { setArrasto(null); setDestino(null) }}
                      title={`${ag.cliente?.nome ?? 'Sem cliente'} — ${ag.servico?.nome ?? ''}${ag.profissional ? ` · ${ag.profissional.nome}` : ''}${comandaAberta ? ' · comanda aberta' : ''}${arrastavel ? ' · arraste para remarcar' : ''}${esticavel ? ' · puxe a borda de baixo para mudar a duração' : ''}`}
                      onClick={e => { e.stopPropagation(); if (Date.now() - fimRedimRef.current < 300) return; onAbrir(ag.id) }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter') onAbrir(ag.id) }}
                      style={{
                        position: 'absolute',
                        top: `${top}px`,
                        left: '3px',
                        right: '3px',
                        height: `${h}px`,
                        // Concluído fica neutro (sem a cor do profissional) e com ✓: dá para ver
                        // de relance o que já foi atendido.
                        background: ag.status === 'concluido' ? 'var(--c-1f)' : `color-mix(in srgb, ${corDoProfissional(ag.profissional_id)} 14%, var(--c-26))`,
                        border: comandaAberta ? '1px solid rgba(245,158,11,.7)' : ag.status === 'concluido' ? '1px dashed var(--c-3a)' : '1px solid var(--c-3a)',
                        borderLeft: `3px solid ${corDoProfissional(ag.profissional_id)}`,
                        borderRadius: '5px',
                        padding: '4px 7px',
                        overflow: 'hidden',
                        cursor: arrastavel ? 'grab' : 'pointer',
                        zIndex: redimAqui ? 3 : 1,
                        opacity: arrasto?.id === ag.id ? 0.35 : ag.status === 'cancelado' || ag.status === 'nao_compareceu' ? 0.5 : ag.status === 'concluido' ? 0.8 : 1,
                      }}
                    >
                      <p style={{
                        fontSize: '11px', fontWeight: 600, color: ag.status === 'concluido' ? 'var(--c-a3)' : 'var(--c-fff)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        lineHeight: 1.2,
                      }}>
                        {ag.status === 'concluido' && <Check size={10} strokeWidth={3} style={{ marginRight: '4px', verticalAlign: '-1px', color: '#22c55e' }} aria-label="Concluído" />}
                        {ag.cliente?.nome ?? 'Sem cliente'}
                        {h < 40 && mostrarProf && <span style={{ fontWeight: 400, color: 'var(--t-66)' }}> · {ag.profissional!.nome.split(' ')[0]}</span>}
                      </p>
                      {(h >= 40 || redimAqui) && (
                        <p style={{
                          fontSize: '10px', color: 'var(--t-66)',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          marginTop: '2px',
                        }}>
                          {redimAqui
                            ? `${inicioTxt} – ${fimTxt} · ${duracao} min`
                            : <>{inicioTxt}{ag.servico?.nome ? ` · ${ag.servico.nome}` : ''}{mostrarProf ? ` · ${ag.profissional!.nome.split(' ')[0]}` : ''}</>}
                        </p>
                      )}
                      {h >= 52 && !redimAqui && (comandaAberta
                        ? <span className="grade-ag-comanda">Comanda aberta</span>
                        : (
                          <span className={cfg.cls} style={{ fontSize: '9px', padding: '1px 6px', marginTop: '3px', display: 'inline-block' }}>
                            {cfg.label}
                          </span>
                        ))}
                      {esticavel && (
                        <div
                          className="grade-ag-borda"
                          aria-label="Puxe para mudar a duração"
                          onPointerDown={e => comecarRedim(e, ag)}
                          onPointerMove={moverRedim}
                          onPointerUp={soltarRedim}
                          onPointerCancel={soltarRedim}
                          onMouseDown={e => { e.preventDefault(); e.stopPropagation() }}
                          onClick={e => e.stopPropagation()}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      </div>
    </div>
  )
}

const horaAgora = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60 }

/* ══════════════════════════════════════════════════════════
   SEMANAL (celular) — uma coluna por dia
══════════════════════════════════════════════════════════ */
function SemanalView({
  baseDate, setBaseDate, agenda, onDayClick, onAbrir, onRemarcar, onNovo, onRedimensionar, larguraColuna, titulo, diasVisiveis, setDiasVisiveis,
}: {
  /** Celular: quantos dias mostrar a partir do dia escolhido (as colunas dividem a
   *  largura da tela, sem rolar de lado). Sem isso, a semana inteira de seg a dom. */
  diasVisiveis?: number
  setDiasVisiveis?: (n: number) => void
  baseDate: Date
  setBaseDate: (d: Date) => void
  agenda: Agendamento[]
  onDayClick: (d: Date) => void
  onAbrir: (id: string) => void
  /** Arrastar o atendimento para outro dia/horário. Ausente = sem permissão. */
  onRemarcar?: (id: string, dataHora: string) => void
  onNovo?: (dia: string, hora: string) => void
  onRedimensionar?: (id: string, minutos: number) => void
  larguraColuna: number
  /** De quem é a semana (ex.: o nome do profissional). */
  titulo?: string
}) {
  const porDias = !!diasVisiveis
  const inicioFaixa = new Date(baseDate); inicioFaixa.setHours(0, 0, 0, 0)
  const weekDays = porDias
    ? Array.from({ length: diasVisiveis }, (_, i) => somarDias(inicioFaixa, i))
    : getWeekDays(baseDate)
  const todayKey = toKey(new Date())
  const temHoje = weekDays.some(d => toKey(d) === todayKey)

  const navWeek = (n: number) => setBaseDate(somarDias(baseDate, n * (porDias ? diasVisiveis : 7)))

  function agForDay(dayKey: string) {
    return agenda
      .filter(a => a.data_hora.startsWith(dayKey))
      .sort((a, b) => a.data_hora.localeCompare(b.data_hora))
  }

  const ultimo = weekDays[weekDays.length - 1]
  const weekLabel = weekDays.length === 1
    ? `${diaSemanaCurto(weekDays[0])}, ${weekDays[0].getDate()} ${MONTH_NAMES[weekDays[0].getMonth()].slice(0, 3)}`
    : `${weekDays[0].getDate()} ${MONTH_NAMES[weekDays[0].getMonth()].slice(0, 3)} — ${ultimo.getDate()} ${MONTH_NAMES[ultimo.getMonth()].slice(0, 3)}`

  const colunas: ColunaGrade[] = weekDays.map((d, i) => {
    const key = toKey(d)
    const isToday = key === todayKey
    const count = agForDay(key).length
    return {
      chave: key, dia: key, destaque: isToday, onCabecalho: () => onDayClick(d),
      cabecalho: (
        <>
          <p style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.08em', color: isToday ? 'var(--c-fff)' : 'var(--t-55)', marginBottom: '4px' }}>
            {porDias ? diaSemanaCurto(d) : WEEK_DAYS_SHORT[i]}
          </p>
          <p style={{ fontSize: '18px', fontWeight: 700, lineHeight: 1, fontFamily: 'DM Sans, sans-serif', color: isToday ? 'var(--c-fff)' : 'var(--c-a3)' }}>
            {d.getDate()}
          </p>
          {count > 0 && (
            <div style={{ marginTop: '4px', fontSize: '10px', color: 'var(--t-44)', background: 'rgba(var(--ink),0.05)', borderRadius: '99px', padding: '1px 5px', display: 'inline-block' }}>
              {count}
            </div>
          )}
        </>
      ),
    }
  })

  return (
    <div>
      <div className="agenda-nav">
        <button className="btn btn-icon" onClick={() => navWeek(-1)} aria-label={porDias ? 'Dias anteriores' : 'Semana anterior'}><ChevronLeft size={14} /></button>
        <span className="agenda-nav-rotulo">{titulo ? <strong>{titulo} · </strong> : null}{weekLabel}</span>
        <button className="btn btn-icon" onClick={() => navWeek(1)} aria-label={porDias ? 'Próximos dias' : 'Próxima semana'}><ChevronRight size={14} /></button>
        {!temHoje && <button className="btn btn-secondary btn-sm" onClick={() => setBaseDate(new Date())}>Hoje</button>}
      </div>
      {porDias && setDiasVisiveis && (
        <div className="agenda-dias agenda-dias-celular" role="group" aria-label="Quantos dias mostrar">
          {OPCOES_DIAS_CELULAR.map(n => (
            <button key={n} type="button" className={n === diasVisiveis ? 'ativo' : undefined} aria-pressed={n === diasVisiveis} onClick={() => setDiasVisiveis(n)}>
              {n === 1 ? '1 dia' : `${n} dias`}
            </button>
          ))}
        </div>
      )}
      <GradeHorarios
        colunas={colunas}
        larguraColuna={larguraColuna}
        agendamentosDa={c => agForDay(c.dia)}
        onAbrir={onAbrir}
        onRemarcar={onRemarcar ? (id, dataHora) => onRemarcar(id, dataHora) : undefined}
        onNovo={onNovo ? (dia, hora) => onNovo(dia, hora) : undefined}
        onRedimensionar={onRedimensionar}
        rolarAte={horaAgora()}
        colunaInicial={!porDias && temHoje ? todayKey : undefined}
      />
    </div>
  )
}

/* ══════════════════════════════════════════════════════════
   POR PROFISSIONAL — uma coluna por profissional; com 4 a 7 dias,
   cada profissional ganha uma coluna por dia (os dias dele lado a lado)
══════════════════════════════════════════════════════════ */
function ProfissionaisView({
  inicio, setInicio, dias, setDias, agenda, profissionais, onAbrir, onRemarcar, onNovo, onRedimensionar, celular, vazio,
}: {
  inicio: Date
  setInicio: (d: Date) => void
  dias: number
  setDias: (n: number) => void
  agenda: Agendamento[]
  profissionais: Profissional[]
  onAbrir: (id: string) => void
  onRemarcar?: (id: string, dataHora: string, profissionalId?: string) => void
  onNovo?: (dia: string, hora: string, profissionalId?: string) => void
  onRedimensionar?: (id: string, minutos: number) => void
  celular: boolean
  /** Texto quando não há nenhum profissional para mostrar. */
  vazio: string
}) {
  const hoje = toKey(new Date())
  const diasFaixa = Array.from({ length: dias }, (_, i) => somarDias(inicio, i))
  const chaves = diasFaixa.map(toKey)
  const daFaixa = agenda.filter(a => chaves.some(k => a.data_hora.startsWith(k))).sort((a, b) => a.data_hora.localeCompare(b.data_hora))
  const fmtDia = (d: Date, opcoes: Intl.DateTimeFormatOptions) => d.toLocaleDateString('pt-BR', opcoes).replace(/^./, c => c.toUpperCase())
  const rotulo = dias === 1
    ? fmtDia(inicio, { weekday: celular ? 'short' : 'long', day: '2-digit', month: celular ? 'short' : 'long' })
    : `${fmtDia(diasFaixa[0], { weekday: 'short', day: '2-digit', month: 'short' })} — ${fmtDia(diasFaixa[dias - 1], { weekday: 'short', day: '2-digit', month: 'short' })}`
  const temHoje = chaves.includes(hoje)

  const cabecalhoProf = (p: Profissional, qtd: number) => {
    const cor = corDoProfissional(p.id)
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', minWidth: 0 }}>
        <span className="filtro-prof-avatar" style={{ borderColor: cor, color: cor, flexShrink: 0 }}>{initials(p.nome)}</span>
        <span style={{ minWidth: 0, textAlign: 'left' }}>
          <span className="texto-cortado" style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--c-fff)' }}>{p.nome}</span>
          <span style={{ fontSize: '10px', color: 'var(--t-55)' }}>{qtd === 0 ? 'livre' : `${qtd} ${qtd === 1 ? 'atendimento' : 'atendimentos'}`}</span>
        </span>
      </div>
    )
  }

  let colunas: ColunaGrade[]
  let grupos: GrupoGrade[] | undefined
  if (dias === 1) {
    colunas = profissionais.map(p => ({
      chave: p.id, dia: chaves[0], profissionalId: p.id,
      cabecalho: cabecalhoProf(p, daFaixa.filter(a => a.profissional_id === p.id).length),
    }))
  } else {
    // Profissional por profissional, com os dias dele lado a lado.
    grupos = profissionais.map(p => ({
      chave: p.id, span: dias,
      conteudo: cabecalhoProf(p, daFaixa.filter(a => a.profissional_id === p.id).length),
    }))
    colunas = profissionais.flatMap(p => diasFaixa.map((d, i) => {
      const k = chaves[i]
      const qtd = daFaixa.filter(a => a.profissional_id === p.id && a.data_hora.startsWith(k)).length
      return {
        chave: `${p.id}|${k}`, dia: k, profissionalId: p.id, destaque: k === hoje, inicioGrupo: i === 0,
        cabecalho: (
          <div style={{ lineHeight: 1.15 }}>
            <span style={{ display: 'block', fontSize: '10px', textTransform: 'uppercase', letterSpacing: '0.06em', color: k === hoje ? 'var(--c-fff)' : 'var(--t-55)' }}>{diaSemanaCurto(d)}</span>
            <span style={{ fontSize: '14px', fontWeight: 700, color: k === hoje ? 'var(--c-fff)' : 'var(--c-a3)' }}>{d.getDate()}</span>
            {qtd > 0 && <span style={{ fontSize: '10px', color: 'var(--t-44)' }}> · {qtd}</span>}
          </div>
        ),
      }
    }))
  }

  return (
    <div>
      <div className="agenda-nav">
        <button className="btn btn-icon" onClick={() => setInicio(somarDias(inicio, -dias))} aria-label={dias === 1 ? 'Dia anterior' : 'Dias anteriores'}><ChevronLeft size={14} /></button>
        <span className="agenda-nav-rotulo">{rotulo}</span>
        <button className="btn btn-icon" onClick={() => setInicio(somarDias(inicio, dias))} aria-label={dias === 1 ? 'Próximo dia' : 'Próximos dias'}><ChevronRight size={14} /></button>
        <span className="agenda-nav-extra">
        <input
          type="date" className="input agenda-nav-data" aria-label="Escolher o dia"
          value={toKey(inicio)}
          onChange={e => { if (e.target.value) setInicio(new Date(`${e.target.value}T12:00:00`)) }}
        />
        {!celular && <div className="agenda-dias" role="group" aria-label="Quantos dias mostrar">
          {OPCOES_DIAS.map(n => (
            <button key={n} type="button" className={n === dias ? 'ativo' : undefined} aria-pressed={n === dias} onClick={() => setDias(n)}
              title={n === 1 ? 'Um dia' : `${n} dias a partir do dia escolhido`}>
              {n === 1 ? 'Dia' : `${n}d`}
            </button>
          ))}
        </div>}
        {!temHoje && <button className="btn btn-secondary btn-sm" onClick={() => setInicio(new Date())}>Hoje</button>}
        </span>
      </div>
      {colunas.length === 0 ? (
        <div className="card" style={{ padding: '48px', textAlign: 'center', color: 'var(--t-44)', fontSize: '13px' }}>{vazio}</div>
      ) : (
        <GradeHorarios
          colunas={colunas}
          grupos={grupos}
          larguraColuna={celular ? 0 : dias === 1 ? 150 : 92}
          agendamentosDa={c => daFaixa.filter(a => a.profissional_id === c.profissionalId && a.data_hora.startsWith(c.dia))}
          onAbrir={onAbrir}
          onRemarcar={onRemarcar}
          onNovo={onNovo}
          onRedimensionar={onRedimensionar}
          rolarAte={horaAgora()}
        />
      )}
    </div>
  )
}

/* ══════════════════════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════════════════════ */
export default function Agenda() {
  const { podeEditar: podeEditarTela, podeVer: podeVerTela, verVendasOutros, verAgendamentosOutros } = usePermissoes()
  const { profissionalId: meuProfissional } = usePerfil()
  const { usarWhatsapp } = useLoja()
  const podeEditar = podeEditarTela('agenda')
  const podeVender = podeEditarTela('pdv')
  const podeTirarComissao = podeEditarTela('comissoes')
  const navigate = useNavigate()
  const [agAbertoId, setAgAbertoId] = useState<string | null>(null)
  const [lembretesAberto, setLembretesAberto] = useState(false)
  const [vendaAbertaId, setVendaAbertaId] = useState<string | null>(null)
  // "Gerar venda": modal de venda do atendimento e o aviso depois de vender.
  const [vendaAgId, setVendaAgId] = useState<string | null>(null)
  const [vendaFeita, setVendaFeita] = useState<{ comandaId: string; total: number; vinculada: boolean } | null>(null)
  const celular = useCelular()
  // Celular: Semanal (a semana de um profissional) ou Profissionais; quem
  // tem profissional ligado abre na própria semana. Computador: só Profissionais.
  const [visaoCelular, setVisaoCelular] = useState<ViewMode>(() => {
    const v = lerStorage(VISAO_KEY)
    return v === 'semanal' || v === 'profissionais' ? v : 'semanal'
  })
  const viewMode: ViewMode = celular ? visaoCelular : 'profissionais'
  function escolherVisao(v: ViewMode) { setVisaoCelular(v); gravarStorage(VISAO_KEY, v) }
  // Quantos dias a visão Profissionais mostra (1, 4, 5, 6 ou 7).
  const [dias, setDiasState] = useState(() => {
    const n = Number(lerStorage(DIAS_KEY))
    return OPCOES_DIAS.includes(n) ? n : 1
  })
  function setDias(n: number) { setDiasState(n); gravarStorage(DIAS_KEY, String(n)) }
  // Celular, visão Dias: quantos dias a partir do escolhido (padrão 3).
  const [diasCelular, setDiasCelularState] = useState(() => {
    const n = Number(lerStorage(DIAS_CELULAR_KEY))
    return OPCOES_DIAS_CELULAR.includes(n) ? n : 3
  })
  function setDiasCelular(n: number) { setDiasCelularState(n); gravarStorage(DIAS_CELULAR_KEY, String(n)) }
  const [ocultarFinalizados, setOcultarFinalizados] = useState(() => lerStorage(OCULTAR_KEY) === '1')
  // ?dia=YYYY-MM-DD (volta da venda de um atendimento): abre a agenda naquele dia.
  const [params, setParams] = useSearchParams()
  const [calBase, setCalBase]       = useState(() => {
    const dia = params.get('dia')
    if (dia && /^\d{4}-\d{2}-\d{2}$/.test(dia)) { const [a, m, d] = dia.split('-').map(Number); return new Date(a, m - 1, d) }
    return new Date()
  }) // primeiro dia mostrado (ou um dia da semana, na Semanal)
  // Tira o ?dia da barra depois de usar (recarregar a página volta para hoje).
  useEffect(() => { if (params.has('dia')) setParams(p => { p.delete('dia'); return p }, { replace: true }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [recarga, setRecarga] = useState(0)
  // Profissionais escolhidos no filtro (vazio = todos).
  const [filterProfIds, setFilterProfIds] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem(FILTRO_PROF_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
  })

  const [agenda, setAgenda]         = useState<Agendamento[]>([])
  // Todos os profissionais (inclusive inativos: um inativo com agendamento
  // ou ligado ao usuário ainda aparece na grade); "profissionais" = ativos.
  const [todosProfissionais, setTodosProfissionais] = useState<Profissional[]>([])
  const profissionais = todosProfissionais.filter(p => p.ativo !== false)
  const [servicos, setServicos]     = useState<Servico[]>([])
  const [profServMap, setProfServMap] = useState<Record<string, string[]>>({})
  const [showModal, setShowModal]   = useState(false)
  const [avisoAgenda, setAvisoAgenda] = useState('')

  const [form, setForm] = useState({
    cliente_id: '', cliente_nome: '', profissional_id: '', servico_id: '',
    data: toKey(new Date()), hora: '09:00', obs: '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  useEffect(() => {
    let inicio: string
    let fim: string
    if (viewMode === 'semanal' && celular) {
      inicio = toKey(calBase); fim = toKey(somarDias(calBase, diasCelular - 1))
    } else if (viewMode === 'semanal') {
      const semana = getWeekDays(calBase)
      inicio = toKey(semana[0]); fim = toKey(semana[6])
    } else {
      // No celular a visão Profissionais mostra um dia só (cada profissional numa coluna).
      inicio = toKey(calBase); fim = toKey(somarDias(calBase, (celular ? 1 : dias) - 1))
    }
    supabase
      .from('agendamentos')
      .select(SELECT_AGENDA)
      .gte('data_hora', `${inicio}T00:00:00`)
      .lte('data_hora', `${fim}T23:59:59`)
      .order('data_hora')
      .then(({ data }) => { setAgenda((data ?? []) as Agendamento[]) })
  }, [viewMode, calBase, dias, diasCelular, celular, recarga])

  useEffect(() => {
    supabase.from('profissionais').select('*').order('nome')
      .then(({ data }) => { if (data) setTodosProfissionais(data as Profissional[]) })

    supabase.from('servicos').select('*').eq('ativo', true).order('nome')
      .then(({ data }) => { if (data) setServicos(data as Servico[]) })

    supabase.from('profissional_servicos').select('*')
      .then(({ data }) => {
        if (data) {
          const map: Record<string, string[]> = {}
          ;(data as { profissional_id: string; servico_id: string }[]).forEach(ps => {
            if (!map[ps.profissional_id]) map[ps.profissional_id] = []
            map[ps.profissional_id].push(ps.servico_id)
          })
          setProfServMap(map)
        }
      })
  }, [])

  async function handleSave() {
    if (!form.profissional_id) { setError('Selecione um profissional.'); return }
    if (!form.servico_id) { setError('Selecione o serviço.'); return }
    // Nome digitado sem escolher da lista: cadastra pelo "+" (senão o
    // agendamento ficava como "Cliente" sem nome).
    if (form.cliente_nome.trim() && !form.cliente_id) {
      setError('Cliente sem cadastro: escolha na lista ou toque em "+" para cadastrar com nome e telefone.')
      return
    }
    setSaving(true); setError('')
    const data_hora = `${form.data}T${form.hora}:00`
    const servicoSelecionado = servicos.find(s => s.id === form.servico_id)
    const { error: err } = await supabase.from('agendamentos').insert({
      cliente_id: form.cliente_id || null,
      profissional_id: form.profissional_id,
      servico_id: form.servico_id || null,
      data_hora,
      duracao_minutos: servicoSelecionado?.duracao_minutos ?? 30,
      // Serviço com valor decidido na venda fica sem valor no agendamento.
      valor: servicoSelecionado && !servicoSelecionado.preco_na_venda ? servicoSelecionado.preco : null,
      observacoes: form.obs, status: 'pendente',
    })
    if (err) {
      setError(
        err.code === '23P01'
          ? 'Esse profissional já tem outro atendimento nesse horário.'
          : err.message
      )
      setSaving(false); return
    }
    setShowModal(false)
    // Agendou para um profissional cuja agenda o usuário não vê: avisa,
    // porque o agendamento não vai aparecer na tela dele.
    if (!verAgendamentosOutros && form.profissional_id !== meuProfissional) {
      const nome = profissionais.find(p => p.id === form.profissional_id)?.nome ?? 'o profissional'
      setAvisoAgenda(`Agendado para ${nome}. O agendamento aparece na agenda de ${nome}, não na sua.`)
      setTimeout(() => setAvisoAgenda(''), 6000)
    }
    setForm({ cliente_id: '', cliente_nome: '', profissional_id: '', servico_id: '', data: toKey(new Date()), hora: '09:00', obs: '' })
    setSaving(false)
    setRecarga(n => n + 1)
  }

  // "Gerar venda" registra a venda ali mesmo (só falta a forma de
  // pagamento); a venda fica ligada ao agendamento e ele vira concluído.
  function gerarVenda(id: string) {
    setAgAbertoId(null)
    setVendaAgId(id)
  }

  // Para vender outros itens junto: abre Vendas com a comanda já montada.
  function adicionarItens(id: string) {
    setVendaAgId(null)
    navigate(`/vendas?agendamento=${id}`)
  }

  function vendido(id: string, comandaId: string, total: number, vinculada: boolean) {
    setVendaAgId(null)
    setAgenda(prev => prev.map(a => a.id === id
      ? { ...a, status: vinculada ? 'concluido' : a.status, vendas: [...(a.vendas ?? []), { id: comandaId, status: 'fechada' }] }
      : a))
    setVendaFeita({ comandaId, total, vinculada })
    setTimeout(() => setVendaFeita(v => (v?.comandaId === comandaId ? null : v)), 7000)
  }

  const agAberto = agAbertoId ? agenda.find(a => a.id === agAbertoId) ?? null : null
  const agVenda = vendaAgId ? agenda.find(a => a.id === vendaAgId) ?? null : null

  async function updateStatus(id: string, status: AgendamentoStatus) {
    const anterior = agenda.find(a => a.id === id)?.status
    setAgenda(prev => prev.map(a => a.id === id ? { ...a, status } : a))
    const { error: err } = await supabase.from('agendamentos').update({ status }).eq('id', id)
    if (err && anterior) {
      setAgenda(prev => prev.map(a => a.id === id ? { ...a, status: anterior } : a))
      window.alert(`Não foi possível mudar o status: ${err.message}`)
    }
  }

  // Lembrete aberto no WhatsApp: marca na lista sem recarregar.
  function marcarLembrete(id: string, quando: string) {
    setAgenda(prev => prev.map(a => a.id === id ? { ...a, lembrete_enviado_em: quando } : a))
  }

  // Arrastar na semanal: muda o horário na hora e desfaz se o banco
  // recusar (ex.: o profissional já tem atendimento nesse horário).
  async function remarcar(id: string, dataHora: string, profissionalId?: string) {
    const anterior = agenda.find(a => a.id === id)
    if (!anterior) return
    // Na visão por profissional, soltar na coluna de outro troca também o profissional.
    const outroProf = profissionalId && profissionalId !== anterior.profissional_id ? profissionalId : null
    const novoProf = outroProf ? profissionais.find(p => p.id === outroProf) : undefined
    setAgenda(prev => prev.map(a => a.id === id ? { ...a, data_hora: dataHora, ...(outroProf ? { profissional_id: outroProf, profissional: novoProf ?? a.profissional } : {}) } : a))
    // Vai para o banco com o fuso do navegador (o mesmo usado para exibir).
    const { error: err } = await supabase.from('agendamentos')
      .update({ data_hora: new Date(dataHora).toISOString(), ...(outroProf ? { profissional_id: outroProf } : {}) }).eq('id', id)
    if (err) {
      setAgenda(prev => prev.map(a => a.id === id ? { ...a, data_hora: anterior.data_hora, profissional_id: anterior.profissional_id, profissional: anterior.profissional } : a))
      window.alert(err.code === '23P01' ? 'Esse profissional já tem outro atendimento nesse horário.' : `Não foi possível remarcar: ${err.message}`)
    }
  }

  // Puxar a borda do atendimento: nova duração; desfaz se o banco recusar
  // (ex.: passa a bater com o próximo atendimento do profissional).
  async function redimensionar(id: string, minutos: number) {
    const anterior = agenda.find(a => a.id === id)
    if (!anterior) return
    setAgenda(prev => prev.map(a => a.id === id ? { ...a, duracao_minutos: minutos } : a))
    const { error: err } = await supabase.from('agendamentos').update({ duracao_minutos: minutos }).eq('id', id)
    if (err) {
      setAgenda(prev => prev.map(a => a.id === id ? { ...a, duracao_minutos: anterior.duracao_minutos } : a))
      window.alert(err.code === '23P01' ? 'Assim o atendimento bate com outro do mesmo profissional.' : `Não foi possível mudar a duração: ${err.message}`)
    }
  }

  // Clique no dia da Semanal: abre esse dia na visão Profissionais.
  function handleDayClick(d: Date) {
    setCalBase(d)
    escolherVisao('profissionais')
  }

  // "Ocultar finalizados": some o que já foi feito (concluído) e o que não
  // aconteceu (cancelado, não veio). O período é o que a tela mostra.
  const agendaVisivel = ocultarFinalizados ? agenda.filter(a => !FINALIZADOS.includes(a.status)) : agenda
  const contagemProf: Record<string, number> = {}
  agendaVisivel.forEach(a => { contagemProf[a.profissional_id] = (contagemProf[a.profissional_id] ?? 0) + 1 })
  // Quem vê a agenda de todos: os ativos e os inativos que ainda têm
  // agendamento no período. Sem "ver agendamentos de outros", só o
  // profissional ligado ao usuário (o banco já devolve só os dele),
  // mesmo que o cadastro dele esteja inativo.
  const profissionaisVisiveis = verAgendamentosOutros
    ? todosProfissionais.filter(p => p.ativo !== false || agenda.some(a => a.profissional_id === p.id))
    : todosProfissionais.filter(p => p.id === meuProfissional)
  const meuVisivel = meuProfissional ? profissionaisVisiveis.find(p => p.id === meuProfissional) ?? null : null
  const textoSemProfissional = !verAgendamentosOutros && !meuVisivel
    ? 'Sua conta não está ligada a um profissional, por isso a agenda aparece vazia. Peça ao administrador para ligar a sua conta ao seu cadastro de profissional em Usuários.'
    : 'Nenhum profissional ativo.'

  // Filtro salvo de um profissional que saiu da lista não esconde a agenda.
  const filtroAtivo = filterProfIds.filter(id => profissionaisVisiveis.some(p => p.id === id))
  const agendaFiltrada = filtroAtivo.length > 0 ? agendaVisivel.filter(a => filtroAtivo.includes(a.profissional_id)) : agendaVisivel
  // Semanal (celular): os profissionais do filtro; sem filtro, a semana do
  // profissional ligado ao usuário (ou de todos, se não tiver).
  const semanalProfs = filtroAtivo.length > 0 ? filtroAtivo : meuVisivel ? [meuVisivel.id] : []
  const agendaSemanal = semanalProfs.length > 0 ? agendaVisivel.filter(a => semanalProfs.includes(a.profissional_id)) : agendaVisivel
  const tituloSemanal = semanalProfs.length === 1 ? profissionaisVisiveis.find(p => p.id === semanalProfs[0])?.nome.split(' ')[0] : undefined
  const qtdFinalizados = agenda.filter(a => FINALIZADOS.includes(a.status)).length

  function alternarFinalizados() {
    setOcultarFinalizados(v => { gravarStorage(OCULTAR_KEY, v ? '0' : '1'); return !v })
  }

  // Comanda aberta de um atendimento: continua/fecha na tela de Vendas.
  function abrirComanda(comandaId: string) {
    setAgAbertoId(null)
    navigate(`/vendas?comanda=${comandaId}`)
  }

  // Clique num horário vazio da grade: novo agendamento nesse dia e hora
  // (e, na visão por profissional, já com o profissional da coluna).
  function novoNoHorario(dia: string, hora: string, profissionalId?: string) {
    setError('')
    const vinculado = meuProfissional && profissionais.some(p => p.id === meuProfissional) ? meuProfissional : ''
    setForm(f => {
      const prof = profissionalId || (semanalProfs.length === 1 && viewMode === 'semanal' ? semanalProfs[0] : '') || (filtroAtivo.length === 1 ? filtroAtivo[0] : '') || f.profissional_id || vinculado
      const base = { ...f, data: dia, hora }
      return prof === f.profissional_id ? base : { ...base, profissional_id: prof, servico_id: '' }
    })
    setShowModal(true)
  }

  // O novo agendamento já vem com o profissional filtrado ou, sem
  // filtro, com o profissional vinculado ao usuário. Dá para agendar
  // para qualquer profissional, mesmo sem ver a agenda dos outros.
  function abrirNovo() {
    setError('')
    const vinculado = meuProfissional && profissionais.some(p => p.id === meuProfissional) ? meuProfissional : ''
    // Data: o dia aberto na grade (se não for passado) ou hoje. Hora: hoje,
    // o próximo horário cheio de 15 em 15 min a partir de agora.
    const hojeKey = toKey(new Date())
    const diaTela = viewMode === 'profissionais' ? toKey(calBase) : hojeKey
    const data = diaTela > hojeKey ? diaTela : hojeKey
    let hora = '09:00'
    if (data === hojeKey) {
      const agora = new Date()
      const min = Math.ceil((agora.getHours() * 60 + agora.getMinutes() + 1) / 15) * 15
      hora = min >= 24 * 60 ? '23:45' : `${pad(Math.floor(min / 60))}:${pad(min % 60)}`
    }
    setForm(f => {
      const prof = (filtroAtivo.length === 1 ? filtroAtivo[0] : '') || f.profissional_id || vinculado
      const base = { ...f, data, hora }
      return prof === f.profissional_id ? base : { ...base, profissional_id: prof, servico_id: '' }
    })
    setShowModal(true)
  }

  function escolherProfissionais(ids: string[]) {
    setFilterProfIds(ids)
    try { localStorage.setItem(FILTRO_PROF_KEY, JSON.stringify(ids)) } catch { /* sem storage */ }
  }

  // Só os serviços que o profissional faz; profissional sem nenhum
  // serviço vinculado vê todos (antes ficava com a lista vazia e o
  // agendamento era salvo sem serviço, e a venda não trazia o item).
  const servicosDoProf = profServMap[form.profissional_id] ?? []
  const servicosFiltrados = form.profissional_id && servicosDoProf.length > 0
    ? servicos.filter(s => servicosDoProf.includes(s.id))
    : servicos

  return (
    <div className="page">
      {/* Header */}
      <div className="page-header-row" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '24px', color: 'var(--c-fff)' }}>Agenda</h1>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {celular && (
            <div className="agenda-visoes">
              <ViewBtn active={viewMode === 'semanal'} onClick={() => escolherVisao('semanal')} icon={CalendarDays} label="Dias" />
              <ViewBtn active={viewMode === 'profissionais'} onClick={() => escolherVisao('profissionais')} icon={Users} label="Profissionais" />
            </div>
          )}

          <button
            type="button" className={`btn btn-icon botao-finalizados${ocultarFinalizados ? ' ativo' : ''}`} onClick={alternarFinalizados} aria-pressed={ocultarFinalizados}
            title={ocultarFinalizados
              ? `Finalizados escondidos${qtdFinalizados ? ` (${qtdFinalizados})` : ''}: clique para mostrar`
              : 'Esconder concluídos, cancelados e que não vieram'}
            aria-label={ocultarFinalizados ? 'Mostrar finalizados' : 'Ocultar finalizados'}
          >
            {ocultarFinalizados ? <EyeOff size={14} /> : <Eye size={14} />}
            {ocultarFinalizados && qtdFinalizados > 0 && <span className="botao-finalizados-qtd">{qtdFinalizados}</span>}
          </button>

          {podeEditar && usarWhatsapp && (
            <button className="btn btn-secondary agenda-topo-btn" onClick={() => setLembretesAberto(true)} title="Mandar lembrete no WhatsApp para os clientes de amanhã">
              <MessageCircle size={13} /> Lembretes de amanhã
            </button>
          )}

          {podeVerTela('caixa') && <CaixaAtalho />}
          {podeVender && <ComandasAbertasAtalho />}

          {podeEditar && !celular && (
            <button className="btn btn-secondary agenda-topo-btn agenda-topo-agendar" onClick={abrirNovo}>
              <Plus size={13} strokeWidth={2.5} /> Agendar
            </button>
          )}
          {/* Celular: botão redondo fixo no canto, sempre ao alcance do polegar. */}
          {podeEditar && celular && (
            <button type="button" className="botao-flutuante" onClick={abrirNovo} aria-label="Novo agendamento">
              <Plus size={18} strokeWidth={2.5} /> Agendar
            </button>
          )}
        </div>
      </div>

      <FiltroProfissional
        profissionais={profissionaisVisiveis}
        contagem={contagemProf}
        total={agendaVisivel.length}
        valor={filtroAtivo}
        onChange={escolherProfissionais}
      />

      {/* Views */}
      <AnimatePresence mode="wait">
        <motion.div
          key={viewMode}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18 }}
        >
          {viewMode === 'semanal' && (
            <SemanalView
              baseDate={calBase}
              setBaseDate={setCalBase}
              agenda={agendaSemanal}
              titulo={tituloSemanal}
              larguraColuna={0}
              diasVisiveis={celular ? diasCelular : undefined}
              setDiasVisiveis={celular ? setDiasCelular : undefined}
              onDayClick={handleDayClick}
              onAbrir={setAgAbertoId}
              onRemarcar={podeEditar ? remarcar : undefined}
              onNovo={podeEditar ? novoNoHorario : undefined}
              onRedimensionar={podeEditar ? redimensionar : undefined}
            />
          )}
          {viewMode === 'profissionais' && (
            <ProfissionaisView
              inicio={calBase}
              setInicio={setCalBase}
              dias={celular ? 1 : dias}
              setDias={setDias}
              celular={celular}
              vazio={textoSemProfissional}
              agenda={agendaFiltrada}
              profissionais={filtroAtivo.length > 0 ? profissionaisVisiveis.filter(p => filtroAtivo.includes(p.id)) : profissionaisVisiveis}
              onAbrir={setAgAbertoId}
              onRemarcar={podeEditar ? remarcar : undefined}
              onNovo={podeEditar ? novoNoHorario : undefined}
              onRedimensionar={podeEditar ? redimensionar : undefined}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {/* Card do agendamento */}
      <AnimatePresence>
        {agAberto && (
          <AgendamentoDetalheModal
            key={agAberto.id}
            agendamento={agAberto}
            podeEditar={podeEditar}
            podeVender={podeVender}
            verTodasVendas={verVendasOutros}
            onClose={() => setAgAbertoId(null)}
            onStatus={s => updateStatus(agAberto.id, s)}
            onObservacaoSalva={texto => setAgenda(prev => prev.map(a => a.id === agAberto.id ? { ...a, observacoes: texto || undefined } : a))}
            onGerarVenda={() => gerarVenda(agAberto.id)}
            onVerVenda={comandaId => { setAgAbertoId(null); setVendaAbertaId(comandaId) }}
            onAbrirComanda={abrirComanda}
            onLembrete={quando => marcarLembrete(agAberto.id, quando)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {lembretesAberto && (
          <LembretesModal onClose={() => setLembretesAberto(false)} onEnviado={marcarLembrete} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {vendaAbertaId && (
          <VendaDetalheModal comandaId={vendaAbertaId} onClose={() => setVendaAbertaId(null)} />
        )}
      </AnimatePresence>

      {/* Gerar venda do atendimento */}
      <AnimatePresence>
        {agVenda && (
          <VendaAgendamentoModal
            key={agVenda.id}
            agendamento={agVenda}
            podeTirarComissao={podeTirarComissao}
            onClose={() => setVendaAgId(null)}
            onVendido={(comandaId, total, vinculada) => vendido(agVenda.id, comandaId, total, vinculada)}
            onAdicionarItens={() => adicionarItens(agVenda.id)}
          />
        )}
      </AnimatePresence>

      {/* Aviso de venda registrada */}
      <AnimatePresence>
        {vendaFeita && (
          <motion.div
            className="aviso-flutuante"
            role="status"
            initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16 }}
          >
            <span className="aviso-flutuante-icone"><Check size={14} /></span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ display: 'block', fontSize: '13px', color: 'var(--c-fff)' }}>Venda registrada</strong>
              <span style={{ fontSize: '12px', color: 'var(--c-a3)' }}>{formatCurrency(vendaFeita.total)}{vendaFeita.vinculada ? ' · agendamento concluído' : ''}</span>
            </span>
            <button className="btn btn-secondary btn-sm" onClick={() => { setVendaAbertaId(vendaFeita.comandaId); setVendaFeita(null) }}>Ver venda</button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {avisoAgenda && !vendaFeita && (
          <motion.div
            className="aviso-flutuante"
            role="status"
            initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16 }}
          >
            <span className="aviso-flutuante-icone"><Check size={14} /></span>
            <span style={{ flex: 1, minWidth: 0, fontSize: '13px', color: 'var(--c-fff)' }}>{avisoAgenda}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Novo agendamento */}
      <AnimatePresence>
        {showModal && (
          <ModalFormulario
            icone={<CalendarPlus size={18} />}
            titulo="Novo Agendamento"
            descricao="O horário não pode bater com outro atendimento do mesmo profissional."
            onClose={() => setShowModal(false)}
            onSalvar={handleSave}
            salvando={saving}
            rotuloSalvar="Confirmar"
            erro={error}
          >
            <FormGrade colunas={4}>
              <Campo rotulo="Cliente" span={2}>
                <ClienteBusca
                  nome={form.cliente_nome} clienteId={form.cliente_id || null}
                  placeholder="Digite o nome ou telefone..."
                  onChange={(nome, id) => setForm(f => ({ ...f, cliente_nome: nome, cliente_id: id ?? '' }))}
                />
              </Campo>
              <Campo rotulo="Profissional *" span={2}>
                <CampoBusca
                  titulo="Profissionais" placeholder="Digite o nome..."
                  opcoes={profissionais.map(p => ({ id: p.id, nome: p.nome, detalhe: p.especialidade }))}
                  valor={form.profissional_id} onChange={id => setForm(f => ({ ...f, profissional_id: id, servico_id: '' }))}
                />
              </Campo>
              <Campo rotulo="Serviço *" span={2}>
                <CampoBusca
                  titulo="Serviços" placeholder="Digite o serviço..."
                  opcoes={servicosFiltrados.map(s => ({ id: s.id, nome: s.nome, detalhe: s.preco_na_venda ? 'valor na venda' : formatCurrency(s.preco) }))}
                  valor={form.servico_id} onChange={id => setForm(f => ({ ...f, servico_id: id }))}
                />
              </Campo>
              <Campo rotulo="Data">
                <input type="date" className="input" value={form.data} onChange={e => setForm(f => ({ ...f, data: e.target.value }))} />
              </Campo>
              <Campo rotulo="Hora">
                <input type="time" className="input" value={form.hora} onChange={e => setForm(f => ({ ...f, hora: e.target.value }))} />
              </Campo>
              <Campo rotulo="Observações" span="total">
                <textarea className="input textarea" style={{ minHeight: '64px' }} placeholder="Opcional..." value={form.obs} onChange={e => setForm(f => ({ ...f, obs: e.target.value }))} />
              </Campo>
            </FormGrade>
          </ModalFormulario>
        )}
      </AnimatePresence>
    </div>
  )
}
