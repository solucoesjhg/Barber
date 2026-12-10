# Conector de IA (piloto JHG)

API REST somente leitura que liga um agente de IA (Custom GPT, Claude,
Gemini, Muse...) aos dados de uma loja do Barber ERP. É a implementação
de referência do contrato do *Conector Universal de IA* da JHG, com o
Barber ERP como primeiro sistema ligado.

## Como colocar no ar

1. **Banco**: rode `supabase/migrations/20261210000001_conector_ia.sql` no
   SQL Editor (como as outras migrações).
2. **Edge Function**: publique esta pasta como `conector-ia`, **sem**
   verificação de JWT (a autenticação é pela chave da loja):

   ```sh
   supabase functions deploy conector-ia --no-verify-jwt
   ```

   O `supabase/config.toml` já marca a função com `verify_jwt = false`.
   Se publicar pelo painel do Supabase, confira que *Enforce JWT
   verification* ficou desligado na função.
3. **Chave**: no Barber ERP, o administrador da loja abre
   **Configurações → Assistente de IA** e cria uma chave. Ela aparece uma
   vez só.

Opcional: com domínio próprio (ex.: `api.solucoesjhg.com.br`), defina a
variável `CONECTOR_IA_URL_PUBLICA` na função para o `openapi.json`
apontar para ele.

## Ligar no ChatGPT (Custom GPT)

1. Criar um GPT → Configurar → **Ações** → *Importar de URL* →
   `https://<projeto>.supabase.co/functions/v1/conector-ia/v1/openapi.json`
2. Autenticação: **Chave de API**, tipo **Personalizado**, cabeçalho
   `X-API-Key`, e cole a chave da loja.
3. Nas instruções do GPT, algo como: *"Você é o assistente comercial da
   loja. Use as ações para consultar estoque, preços e clientes. Se uma
   consulta vier sem resultado, peça outro termo; não tente sinônimos."*

Outros agentes que aceitam OpenAPI usam o mesmo endereço e o mesmo
cabeçalho. Para o Claude (conectores MCP), o próximo passo é um servidor
MCP sobre esta mesma API; ainda não está feito.

## Endpoints

Todos `GET`, com a chave em `X-API-Key` (ou `Authorization: Bearer`).

| Endpoint | Filtros | Para quê |
| --- | --- | --- |
| `/v1/produtos` | `busca`, `situacao` (`todos`, `estoque_baixo`, `parado`), `dias_sem_venda` (padrão 60) | Comprador (estoque baixo + `sugestao_compra`), ofertas (parados), vendedor (saldo e `preco_minimo`) |
| `/v1/produtos/{codigo}/detalhes` | `codigo` ou SKU | Produto e as últimas entradas de mercadoria |
| `/v1/clientes` | `busca`, `situacao` (`todos`, `vencido`, `a_vencer`), `codigo` | Cobrança (vencidos do maior valor para o menor) e crédito do cliente |
| `/v1/openapi.json` | — (sem chave) | Contrato para importar no agente |

Regras de toda resposta: no máximo 15 itens, campos vazios omitidos,
campo `instrucao` quando não há resultado ou quando há mais de 15, e
limite de 30 consultas por minuto por chave (`429`). Consulta que passa
de 5 s volta `504`.

## O que o piloto não cobre (diferenças para o plano)

- **Kit, lote e validade**: o Barber ERP não tem. `tipo_item` é sempre
  `NORMAL` e o detalhe do produto são as entradas de mercadoria.
- **Limite de crédito**: o Barber ERP não tem por cliente;
  `limite_disponivel` não aparece. `status_credito` vem dos títulos em
  aberto (`EM_ATRASO`, `EM_DIA`, `SEM_PENDENCIAS`).
- **Telefone do cliente** fica de fora (LGPD); a mensagem de cobrança é
  preparada pelo agente e enviada por quem aprova.
- **Modo planilha (CSV)** e **Agente Local WebSocket** são para ERPs de
  terceiros; aqui os dados já estão no Supabase.

## Arquivos

- `index.ts` — entrada da Edge Function (Deno): liga o `handler` ao banco.
- `handler.ts` — rotas, autenticação, prazo de 5 s e formato das respostas.
- `openapi.ts` — o contrato OpenAPI 3.1.
