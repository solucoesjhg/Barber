import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, KeyRound } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatDate, formatDateTime } from '../lib/utils'
import { Linha, Chave } from './ConfigLinha'

interface ChaveIA {
  id: string
  nome: string
  prefixo: string
  ver_custo: boolean
  desconto_maximo: number | null
  created_at: string
  ultimo_uso: string | null
  revogada_em: string | null
  consultas_30d: number
}

const URL_API = `${String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')}/functions/v1/conector-ia/v1`
const URL_OPENAPI = `${URL_API}/openapi.json`

const EXEMPLOS = [
  { titulo: 'Compras', texto: 'Quais produtos estão com estoque baixo? Monte uma lista de compra com a quantidade sugerida.' },
  { titulo: 'Ofertas', texto: 'Quais produtos estão parados há mais de 60 dias? Crie um post de Instagram com uma oferta para eles.' },
  { titulo: 'Vendedor', texto: 'Tem pomada matte em estoque? Qual o menor preço que posso fazer?' },
  { titulo: 'Cobrança', texto: 'Quem está com parcela vencida? Escreva uma mensagem educada de lembrete para cada um.' },
]

/** Aba "Assistente de IA" de Configurações: chaves do Conector de IA. */
export default function ConectorIA() {
  const [chaves, setChaves] = useState<ChaveIA[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [nome, setNome] = useState('')
  const [verCusto, setVerCusto] = useState(false)
  const [desconto, setDesconto] = useState('')
  const [criando, setCriando] = useState(false)
  const [chaveNova, setChaveNova] = useState<string | null>(null)
  const [copiado, setCopiado] = useState('')

  const carregar = useCallback(() => {
    supabase.rpc('listar_chaves_ia').then(({ data, error }) => {
      if (error) setErro(error.message)
      else setChaves((data as ChaveIA[] | null) ?? [])
      setCarregando(false)
    })
  }, [])

  useEffect(() => { carregar() }, [carregar])

  function copiar(texto: string, qual: string) {
    navigator.clipboard?.writeText(texto).then(() => {
      setCopiado(qual)
      setTimeout(() => setCopiado(c => (c === qual ? '' : c)), 2000)
    })
  }

  async function criar() {
    const descontoNum = desconto.trim() === '' ? null : Number(desconto.replace(',', '.'))
    if (!nome.trim()) { setErro('Dê um nome para a chave (ex.: ChatGPT do dono).'); return }
    if (descontoNum !== null && (Number.isNaN(descontoNum) || descontoNum < 0 || descontoNum > 100)) {
      setErro('O desconto máximo deve ficar entre 0% e 100%.'); return
    }
    setCriando(true); setErro('')
    const { data, error } = await supabase.rpc('criar_chave_ia', {
      p_nome: nome.trim(), p_ver_custo: verCusto, p_desconto_maximo: descontoNum,
    })
    setCriando(false)
    if (error) { setErro(error.message); return }
    setChaveNova((data as { chave: string }).chave)
    setNome(''); setVerCusto(false); setDesconto('')
    carregar()
  }

  async function revogar(c: ChaveIA) {
    if (!window.confirm(`Revogar a chave "${c.nome}"? O agente de IA que usa essa chave para de funcionar na hora.`)) return
    setErro('')
    const { error } = await supabase.rpc('revogar_chave_ia', { p_id: c.id })
    if (error) { setErro(error.message); return }
    carregar()
  }

  const ativas = chaves.filter(c => !c.revogada_em)
  const revogadas = chaves.filter(c => c.revogada_em)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <p className="aviso-info">
        Ligue o ChatGPT, Claude, Gemini ou outro agente de IA ao estoque e ao crediário da loja.
        A consulta é <strong>somente leitura</strong>, traz no máximo 15 itens por vez e não inclui CPF,
        endereço, telefone nem dados bancários dos clientes.
      </p>
      {erro && <p className="aviso-erro">{erro}</p>}

      {chaveNova && (
        <div className="aviso-info" style={{ borderStyle: 'solid', borderColor: 'var(--cor-loja, #22c55e)', color: 'var(--text)' }}>
          <p style={{ fontWeight: 600, marginBottom: '6px' }}>Chave criada. Copie e guarde agora: ela não aparece de novo.</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <code style={{ fontSize: '12px', wordBreak: 'break-all', flex: '1 1 260px', padding: '6px 8px', borderRadius: '6px', background: 'rgba(var(--ink), 0.06)' }}>{chaveNova}</code>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => copiar(chaveNova, 'nova')} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              {copiado === 'nova' ? <Check size={12} /> : <Copy size={12} />} {copiado === 'nova' ? 'Copiada' : 'Copiar'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setChaveNova(null)}>Pronto</button>
          </div>
        </div>
      )}

      <div className="cfg-lista">
        <Linha rotulo="Endereço da API" ajuda={<span style={{ wordBreak: 'break-all' }}>{URL_API}</span>}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copiar(URL_API, 'api')} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            {copiado === 'api' ? <Check size={12} /> : <Copy size={12} />} {copiado === 'api' ? 'Copiado' : 'Copiar'}
          </button>
        </Linha>
        <Linha rotulo="Contrato OpenAPI" ajuda="Cole este endereço no agente de IA (no ChatGPT: Ações → Importar de URL)">
          <div style={{ display: 'flex', gap: '6px' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => copiar(URL_OPENAPI, 'openapi')} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              {copiado === 'openapi' ? <Check size={12} /> : <Copy size={12} />} {copiado === 'openapi' ? 'Copiado' : 'Copiar'}
            </button>
            <a className="btn btn-secondary btn-sm" href={URL_OPENAPI} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--text)', textDecoration: 'none' }}>
              <ExternalLink size={12} /> Abrir
            </a>
          </div>
        </Linha>
        <Linha rotulo="Autenticação" ajuda="Chave de API no cabeçalho X-API-Key (ou Authorization: Bearer)">
          <span style={{ fontSize: '12px', color: 'var(--c-55)' }}>X-API-Key</span>
        </Linha>
      </div>

      <h2 style={{ fontSize: '14px', color: 'var(--c-fff)', marginTop: '4px' }}>Nova chave</h2>
      <div className="cfg-lista">
        <Linha rotulo="Nome" ajuda="Para saber quem usa (ex.: ChatGPT do dono, Vendedor externo)">
          <input className="input cfg-input" style={{ width: '240px' }} maxLength={60} value={nome} onChange={e => setNome(e.target.value)} />
        </Linha>
        <Linha rotulo="Mostrar o custo dos produtos" ajuda="Útil para compras; deixe desligado para vendedores">
          <Chave checked={verCusto} onChange={setVerCusto} />
        </Linha>
        <Linha rotulo="Desconto máximo (%)" ajuda="Mostra o preço mínimo que o vendedor pode dar. Vazio = não mostra">
          <input className="input cfg-input" style={{ width: '90px' }} inputMode="decimal" placeholder="—" value={desconto} onChange={e => setDesconto(e.target.value)} />
        </Linha>
        <Linha rotulo="">
          <button type="button" className="btn btn-primary btn-sm" onClick={criar} disabled={criando} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <KeyRound size={12} /> {criando ? 'Criando...' : 'Criar chave'}
          </button>
        </Linha>
      </div>

      <h2 style={{ fontSize: '14px', color: 'var(--c-fff)', marginTop: '4px' }}>Chaves da loja</h2>
      <div className="cfg-lista">
        {carregando && <Linha rotulo="Carregando...">{null}</Linha>}
        {!carregando && ativas.length === 0 && <Linha rotulo="Nenhuma chave ativa" ajuda="Crie uma acima para ligar um agente de IA">{null}</Linha>}
        {ativas.map(c => (
          <Linha
            key={c.id}
            rotulo={c.nome}
            ajuda={[
              `${c.prefixo}…`,
              `criada em ${formatDate(c.created_at)}`,
              c.ultimo_uso ? `último uso ${formatDateTime(c.ultimo_uso)}` : 'nunca usada',
              `${c.consultas_30d} consulta${c.consultas_30d === 1 ? '' : 's'} em 30 dias`,
              c.ver_custo ? 'mostra custo' : null,
              c.desconto_maximo != null ? `desconto até ${String(c.desconto_maximo).replace('.', ',')}%` : null,
            ].filter(Boolean).join(' · ')}
          >
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => revogar(c)}>Revogar</button>
          </Linha>
        ))}
        {revogadas.map(c => (
          <Linha key={c.id} rotulo={<span style={{ color: 'var(--c-55)', textDecoration: 'line-through' }}>{c.nome}</span>} ajuda={`${c.prefixo}… · revogada em ${formatDate(c.revogada_em!)}`}>
            <span style={{ fontSize: '12px', color: 'var(--c-55)' }}>Revogada</span>
          </Linha>
        ))}
      </div>

      <h2 style={{ fontSize: '14px', color: 'var(--c-fff)', marginTop: '4px' }}>O que pedir ao assistente</h2>
      <div className="cfg-lista">
        {EXEMPLOS.map(ex => (
          <Linha key={ex.titulo} rotulo={ex.titulo} ajuda={ex.texto}>
            <button type="button" className="btn btn-icon" title="Copiar" aria-label={`Copiar exemplo de ${ex.titulo}`} onClick={() => copiar(ex.texto, ex.titulo)} style={{ width: '30px', height: '30px' }}>
              {copiado === ex.titulo ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </Linha>
        ))}
      </div>
    </div>
  )
}
