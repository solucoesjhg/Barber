import type { ReactNode } from 'react'

/** Uma configuração: nome (e uma linha de ajuda) à esquerda, controle à direita. */
export function Linha({ rotulo, ajuda, children }: { rotulo: ReactNode; ajuda?: ReactNode; children: ReactNode }) {
  return (
    <div className="cfg-linha">
      <div style={{ minWidth: 0 }}>
        <p className="cfg-rotulo">{rotulo}</p>
        {ajuda && <p className="cfg-ajuda">{ajuda}</p>}
      </div>
      <div className="cfg-controle">{children}</div>
    </div>
  )
}

/** Liga/desliga. */
export function Chave({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cfg-chave">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span />
    </label>
  )
}
