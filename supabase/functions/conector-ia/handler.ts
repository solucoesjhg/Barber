// Conector de IA (piloto JHG): roteamento, autenticação por chave e
// formato das respostas. Sem dependência do Deno, para poder ser
// testado fora do Supabase; o index.ts liga isto ao banco.

import { gerarOpenApi } from './openapi.ts'

/** Chama public.ia_consultar no banco e devolve o JSON dela. */
export type Consultar = (
  hash: string,
  recurso: string,
  params: Record<string, string>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>

export interface Opcoes {
  consultar: Consultar
  /** Endereço público da API, até o /v1 (sem barra no fim). */
  urlPublica: string
  /** Tempo máximo da consulta ao banco (padrão 5 s). */
  timeoutMs?: number
}

const FORMATO_CHAVE = /^jhg_[0-9a-f]{48}$/

const CABECALHOS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-api-key, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
}

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), { status, headers: CABECALHOS })
}

async function sha256Hex(texto: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

/** Chave do cabeçalho X-API-Key ou Authorization: Bearer. */
function lerChave(req: Request): string | null {
  const direta = req.headers.get('x-api-key')?.trim()
  if (direta) return direta
  const auth = req.headers.get('authorization')?.trim() ?? ''
  const m = auth.match(/^Bearer\s+(.+)$/i)
  return m ? m[1].trim() : null
}

/** Só os filtros conhecidos, sem vazios e com tamanho limitado. */
function filtros(url: URL, nomes: string[]): Record<string, string> {
  const params: Record<string, string> = {}
  for (const nome of nomes) {
    const valor = url.searchParams.get(nome)?.trim()
    if (valor) params[nome] = valor.slice(0, 100)
  }
  return params
}

interface Rota { recurso: string; params: Record<string, string> }

/** Caminho depois do último /v1 (o Supabase põe o nome da função antes). */
function rotear(url: URL): Rota | 'raiz' | 'openapi' | null {
  const m = url.pathname.match(/^.*\/v1(?:\/(.*))?$/)
  if (!m) return url.pathname.replace(/\/+$/, '').endsWith('conector-ia') ? 'raiz' : null
  const resto = (m[1] ?? '').replace(/\/+$/, '')
  if (resto === '') return 'raiz'
  if (resto === 'openapi.json') return 'openapi'
  if (resto === 'produtos') {
    return { recurso: 'produtos', params: filtros(url, ['busca', 'situacao', 'dias_sem_venda']) }
  }
  const det = resto.match(/^produtos\/([^/]+)\/detalhes$/)
  if (det) {
    let codigo: string
    try { codigo = decodeURIComponent(det[1]) } catch { return null }
    return { recurso: 'produto_detalhes', params: { codigo: codigo.slice(0, 100) } }
  }
  if (resto === 'clientes') {
    return { recurso: 'clientes', params: filtros(url, ['busca', 'situacao', 'codigo']) }
  }
  return null
}

export async function atender(req: Request, op: Opcoes): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CABECALHOS })
  if (req.method !== 'GET') return json(405, { erro: 'Use GET. Esta API é somente leitura.' })

  const url = new URL(req.url)
  const rota = rotear(url)
  if (rota === null) {
    return json(404, { erro: 'Endereço não encontrado.', instrucao: 'Use apenas as operações descritas no openapi.json.' })
  }
  if (rota === 'openapi') return json(200, gerarOpenApi(op.urlPublica))
  if (rota === 'raiz') {
    return json(200, {
      nome: 'Conector de IA JHG — Barber ERP',
      versao: '1.0.0',
      openapi: `${op.urlPublica}/v1/openapi.json`,
      recursos: ['/v1/produtos', '/v1/produtos/{codigo}/detalhes', '/v1/clientes'],
    })
  }

  const chave = lerChave(req)
  if (!chave || !FORMATO_CHAVE.test(chave)) {
    return json(401, {
      erro: 'Chave de API ausente ou em formato inválido.',
      instrucao: 'Não tente de novo. Peça ao usuário para conferir a chave do Assistente de IA no Barber ERP.',
    })
  }

  const controle = new AbortController()
  const prazo = setTimeout(() => controle.abort(), op.timeoutMs ?? 5000)
  let resultado: Record<string, unknown>
  try {
    resultado = await op.consultar(await sha256Hex(chave), rota.recurso, rota.params, controle.signal)
  } catch (e) {
    if (controle.signal.aborted) {
      return json(504, {
        erro: 'A consulta demorou demais.',
        instrucao: 'Não repita agora. Avise o usuário que o sistema da loja está lento e tente mais tarde.',
      })
    }
    console.error('conector-ia: falha na consulta', e)
    return json(502, {
      erro: 'Não foi possível consultar o sistema da loja.',
      instrucao: 'Não repita agora. Avise o usuário e tente mais tarde.',
    })
  } finally {
    clearTimeout(prazo)
  }

  const { status, ...corpo } = resultado ?? {}
  const codigo = typeof status === 'number' && status >= 200 && status < 600 ? status : 200
  return json(codigo, corpo)
}
