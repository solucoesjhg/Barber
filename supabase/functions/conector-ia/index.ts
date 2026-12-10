// Edge Function do Conector de IA (piloto JHG).
//
// Publicar: supabase functions deploy conector-ia --no-verify-jwt
// (ou pelo painel, desligando "Enforce JWT verification"). A autenticação
// é pela chave do Assistente de IA, não pelo login do Supabase.
//
// Variáveis: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda
// Edge Function. CONECTOR_IA_URL_PUBLICA é opcional, para quando a API
// tiver domínio próprio (ex.: https://api.solucoesjhg.com.br).

import { createClient } from 'npm:@supabase/supabase-js@2'
import { atender } from './handler.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const db = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const urlPublica = (Deno.env.get('CONECTOR_IA_URL_PUBLICA') ?? `${supabaseUrl}/functions/v1/conector-ia`).replace(/\/+$/, '')

Deno.serve(req => atender(req, {
  urlPublica,
  consultar: async (hash, recurso, params, signal) => {
    const { data, error } = await db
      .rpc('ia_consultar', { p_hash: hash, p_recurso: recurso, p_params: params })
      .abortSignal(signal)
    if (error) throw error
    return data as Record<string, unknown>
  },
}))
