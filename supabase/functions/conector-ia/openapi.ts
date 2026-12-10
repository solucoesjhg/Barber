// Contrato OpenAPI do Conector de IA. É o arquivo que se cola no Custom
// GPT (Actions) e em qualquer agente que aceite OpenAPI. As descrições
// são escritas para o agente: dizem quando usar cada operação.

export function gerarOpenApi(urlPublica: string) {
  const busca = {
    name: 'busca', in: 'query', required: false,
    description: 'Palavras do nome (ou SKU). Todas precisam aparecer; acento e maiúscula não importam.',
    schema: { type: 'string', maxLength: 100 },
  }
  const respostaLista = (item: string) => ({
    description: 'Até 15 itens. Leia o campo instrucao quando vier.',
    content: { 'application/json': { schema: {
      type: 'object',
      properties: {
        total_encontrado: { type: 'integer' },
        mostrando: { type: 'integer' },
        itens: { type: 'array', items: { $ref: `#/components/schemas/${item}` } },
        instrucao: { type: 'string', description: 'Orientação para o agente (por exemplo, não repetir a consulta).' },
      },
    } } },
  })
  const erro = { description: 'Erro', content: { 'application/json': { schema: { $ref: '#/components/schemas/Erro' } } } }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Barber ERP — Conector de IA JHG',
      version: '1.0.0',
      description:
        'Consulta somente leitura de produtos, estoque e crediário de clientes de uma loja. ' +
        'Cada resposta traz no máximo 15 itens. Se vier o campo instrucao, siga-o. ' +
        'Nunca repita a mesma consulta com sinônimos quando não houver resultado: peça outro termo ao usuário.',
    },
    servers: [{ url: `${urlPublica}/v1` }],
    security: [{ chaveApi: [] }],
    paths: {
      '/produtos': {
        get: {
          operationId: 'listarProdutos',
          summary: 'Produtos, estoque e preços',
          description:
            'Busca produtos por nome. situacao=estoque_baixo lista o que precisa comprar (com sugestao_compra); ' +
            'situacao=parado lista o que tem estoque e não vende há dias_sem_venda dias (bom para ofertas).',
          parameters: [
            busca,
            { name: 'situacao', in: 'query', required: false, schema: { type: 'string', enum: ['todos', 'estoque_baixo', 'parado'], default: 'todos' } },
            { name: 'dias_sem_venda', in: 'query', required: false, description: 'Usado com situacao=parado. Padrão 60.', schema: { type: 'integer', minimum: 1, default: 60 } },
          ],
          responses: { 200: respostaLista('Produto'), 400: erro, 401: erro, 429: erro },
        },
      },
      '/produtos/{codigo}/detalhes': {
        get: {
          operationId: 'detalharProduto',
          summary: 'Um produto e as últimas entradas de mercadoria',
          description: 'Use o codigo (ou o sku) que veio de listarProdutos. Mostra quando e quanto a loja comprou por último.',
          parameters: [{ name: 'codigo', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            200: {
              description: 'Produto e detalhes (até 15).',
              content: { 'application/json': { schema: {
                type: 'object',
                properties: {
                  produto: { $ref: '#/components/schemas/Produto' },
                  detalhes: { type: 'array', items: { $ref: '#/components/schemas/DetalheProduto' } },
                  mostrando: { type: 'integer' },
                  instrucao: { type: 'string' },
                },
              } } },
            },
            401: erro, 429: erro,
          },
        },
      },
      '/clientes': {
        get: {
          operationId: 'listarClientes',
          summary: 'Clientes e situação do crediário',
          description:
            'Busca clientes por nome. situacao=vencido lista quem tem parcela vencida, do maior valor para o menor ' +
            '(para cobrança). situacao=a_vencer lista quem tem parcela a vencer. Não traz CPF, endereço nem telefone.',
          parameters: [
            busca,
            { name: 'situacao', in: 'query', required: false, schema: { type: 'string', enum: ['todos', 'vencido', 'a_vencer'], default: 'todos' } },
            { name: 'codigo', in: 'query', required: false, description: 'Código de um cliente já listado.', schema: { type: 'string' } },
          ],
          responses: { 200: respostaLista('Cliente'), 400: erro, 401: erro, 429: erro },
        },
      },
    },
    components: {
      securitySchemes: {
        chaveApi: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        Produto: {
          type: 'object',
          description: 'Campos vazios não aparecem.',
          properties: {
            codigo: { type: 'string' },
            sku: { type: 'string' },
            descricao: { type: 'string' },
            categoria: { type: 'string' },
            tipo_item: { type: 'string', enum: ['NORMAL', 'KIT', 'RASTREAVEL'] },
            unidade: { type: 'string' },
            saldo_disponivel: { type: 'number' },
            estoque_minimo: { type: 'number' },
            estoque_maximo: { type: 'number' },
            abaixo_do_minimo: { type: 'boolean' },
            sugestao_compra: { type: 'number', description: 'Quanto comprar para voltar ao estoque máximo (ou ao dobro do mínimo).' },
            preco_venda: { type: 'number' },
            preco_minimo: { type: 'number', description: 'Menor preço que o vendedor pode dar (só em chaves com desconto máximo).' },
            preco_custo: { type: 'number', description: 'Só em chaves com permissão de ver o custo.' },
            vendidos_30d: { type: 'number' },
            vendidos_90d: { type: 'number' },
            ultima_venda: { type: 'string', format: 'date' },
            dias_sem_venda: { type: 'integer' },
            nunca_vendido: { type: 'boolean' },
            observacao_extra: { type: 'string' },
          },
        },
        DetalheProduto: {
          type: 'object',
          properties: {
            tipo_detalhe: { type: 'string', enum: ['ENTRADA', 'LOTE', 'COMPONENTE'] },
            identificador: { type: 'string' },
            descricao_detalhe: { type: 'string' },
            quantidade: { type: 'number' },
            data: { type: 'string', format: 'date' },
            observacao_extra: { type: 'string' },
          },
        },
        Cliente: {
          type: 'object',
          description: 'Campos vazios não aparecem.',
          properties: {
            codigo: { type: 'string' },
            nome: { type: 'string' },
            status_credito: { type: 'string', enum: ['EM_ATRASO', 'EM_DIA', 'SEM_PENDENCIAS'] },
            limite_disponivel: { type: 'number' },
            valor_vencido: { type: 'number' },
            valor_a_vencer: { type: 'number' },
            titulos_vencidos: { type: 'integer' },
            vencimento_mais_antigo: { type: 'string', format: 'date' },
            dias_maior_atraso: { type: 'integer' },
            proximo_vencimento: { type: 'string', format: 'date' },
            ultima_compra: { type: 'string', format: 'date' },
            observacao_extra: { type: 'string' },
          },
        },
        Erro: {
          type: 'object',
          properties: { erro: { type: 'string' }, instrucao: { type: 'string' } },
        },
      },
    },
  }
}
