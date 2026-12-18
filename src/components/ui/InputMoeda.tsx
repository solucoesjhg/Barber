import type { InputHTMLAttributes } from 'react'

/**
 * Campo de valor em reais com máscara: a pessoa digita só números e o
 * campo vai formando os centavos (5 → 0,05; 5000 → 50,00), como no app
 * do banco. Antes era um campo numérico sem máscara com "0,00" de exemplo:
 * quem digitava 5000 achando que era 50,00 gravava R$ 5.000.
 *
 * O valor continua sendo a mesma string de antes ("50", "35.5" ou "") e o
 * onChange recebe um objeto com target.value, então os formulários que já
 * usavam <input type="number"> não mudam nada além da tag.
 */
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string | number | null | undefined
  onChange: (e: { target: { value: string } }) => void
}

const formatar = (v: string | number | null | undefined) => {
  if (v === '' || v == null) return ''
  const n = Number(String(v).replace(',', '.'))
  if (!Number.isFinite(n)) return ''
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function InputMoeda({ value, onChange, placeholder = '0,00', ...resto }: Props) {
  delete (resto as Record<string, unknown>).step
  delete (resto as Record<string, unknown>).min
  return (
    <input
      {...resto}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={placeholder}
      value={formatar(value)}
      onChange={e => {
        const digitos = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 11)
        onChange({ target: { value: digitos ? String(Number(digitos) / 100) : '' } })
      }}
      onFocus={e => {
        // Cursor sempre no fim: a máscara cresce da direita para a esquerda.
        const el = e.currentTarget
        requestAnimationFrame(() => { const fim = el.value.length; el.setSelectionRange(fim, fim) })
        resto.onFocus?.(e)
      }}
    />
  )
}
