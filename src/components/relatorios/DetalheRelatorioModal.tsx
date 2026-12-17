import type { ReactNode } from 'react'
import { Printer } from 'lucide-react'
import ModalDetalhe, { Info, InfoGrade, SecaoDetalhe } from '../ui/ModalDetalhe'
import './relatorios.css'

export interface ColunaDetalhe {
  titulo: string
  /** Número: alinhado à direita. */
  numero?: boolean
}

export interface LinhaDetalhe {
  /** Venda da linha: clicar abre o card dela. */
  comandaId?: string
  celulas: string[]
}

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

/**
 * Detalhamento de uma linha do relatório de vendas (um profissional, um
 * produto, uma forma de pagamento): números do período em cima e a lista
 * do que forma esses números. "Imprimir" abre uma folha só com isso
 * (dá para salvar em PDF e mandar para o profissional).
 */
export default function DetalheRelatorioModal({ icone, titulo, subtitulo, resumo, colunas, linhas, total, vazio, onAbrirVenda, onClose }: {
  icone: ReactNode
  titulo: string
  /** Período (vai também na impressão). */
  subtitulo: string
  resumo: { rotulo: string; valor: string; destaque?: boolean }[]
  colunas: ColunaDetalhe[]
  linhas: LinhaDetalhe[]
  total?: string[]
  vazio: string
  onAbrirVenda?: (comandaId: string) => void
  onClose: () => void
}) {
  function imprimir() {
    const w = window.open('', '_blank')
    if (!w) { window.alert('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.'); return }
    const th = colunas.map(c => `<th${c.numero ? ' class="n"' : ''}>${esc(c.titulo)}</th>`).join('')
    const tr = (cel: string[], cls = '') => `<tr${cls ? ` class="${cls}"` : ''}>${cel.map((v, j) => `<td${colunas[j]?.numero ? ' class="n"' : ''}>${esc(v)}</td>`).join('')}</tr>`
    const cards = resumo.map(r => `<div${r.destaque ? ' class="d"' : ''}><span>${esc(r.rotulo)}</span><b>${esc(r.valor)}</b></div>`).join('')
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)} · ${esc(subtitulo)}</title>
<style>
@page{size:A4 landscape;margin:12mm}body{font-family:system-ui,-apple-system,sans-serif;color:#111;font-size:11px;margin:0}
h1{font-size:16px;margin:0 0 2px}.meta{color:#555;margin:0 0 12px}
.cards{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px}.cards div{border:1px solid #ddd;border-radius:6px;padding:6px 10px;min-width:120px}
.cards span{display:block;font-size:9px;text-transform:uppercase;color:#777;letter-spacing:.05em}.cards b{font-size:14px}.cards .d{border-color:#111}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #e2e2e2;vertical-align:top}
th{font-size:9px;text-transform:uppercase;color:#666;letter-spacing:.05em}.n{text-align:right;white-space:nowrap}
tr.t td{font-weight:700;border-top:2px solid #111;border-bottom:none}
</style></head><body>
<h1>${esc(titulo)}</h1><p class="meta">${esc(subtitulo)}</p>
${cards ? `<div class="cards">${cards}</div>` : ''}
<table><thead><tr>${th}</tr></thead><tbody>
${linhas.length ? linhas.map(l => tr(l.celulas)).join('') : `<tr><td colspan="${colunas.length}">${esc(vazio)}</td></tr>`}
${total && linhas.length ? tr(total, 't') : ''}
</tbody></table>
<script>window.onload=function(){window.print()}</script>
</body></html>`)
    w.document.close()
  }

  const grade = colunas.map(c => c.numero ? 'minmax(78px, auto)' : 'minmax(90px, 1fr)').join(' ')

  return (
    <ModalDetalhe
      icone={icone}
      titulo={titulo}
      subtitulo={<span>{subtitulo}</span>}
      onClose={onClose}
      largura={1040}
      acoes={<button type="button" className="btn btn-primary" onClick={imprimir}><Printer size={13} /> Imprimir / PDF</button>}
    >
      {resumo.length > 0 && (
        <InfoGrade>
          {resumo.map(r => <Info key={r.rotulo} rotulo={r.rotulo}>{r.destaque ? <strong>{r.valor}</strong> : r.valor}</Info>)}
        </InfoGrade>
      )}
      <SecaoDetalhe titulo={`Detalhamento (${linhas.length})`}>
        {linhas.length === 0 ? (
          <p style={{ fontSize: '12px', color: 'var(--t-55)' }}>{vazio}</p>
        ) : (
          <div className="rel-detalhe">
            <div className="rel-detalhe-tabela" style={{ gridTemplateColumns: grade }}>
              {colunas.map(c => <span key={c.titulo} className={`rel-detalhe-cab${c.numero ? ' n' : ''}`}>{c.titulo}</span>)}
              {linhas.map((l, i) => {
                const clicavel = !!(l.comandaId && onAbrirVenda)
                return l.celulas.map((v, j) => (
                  <span
                    key={`${i}-${j}`}
                    className={`rel-detalhe-cel${colunas[j]?.numero ? ' n' : ''}${clicavel ? ' clicavel' : ''}${i % 2 ? ' par' : ''}`}
                    onClick={clicavel ? () => onAbrirVenda!(l.comandaId!) : undefined}
                    title={clicavel ? 'Ver a venda' : undefined}
                  >
                    {v}
                  </span>
                ))
              })}
              {total && total.map((v, j) => <span key={`t${j}`} className={`rel-detalhe-cel total${colunas[j]?.numero ? ' n' : ''}`}>{v}</span>)}
            </div>
          </div>
        )}
      </SecaoDetalhe>
    </ModalDetalhe>
  )
}
