#!/usr/bin/env node
/**
 * Conector MCP para o Sienge Plataforma (ERP de construção civil).
 *
 * Servidor MCP (Model Context Protocol) via stdio, sem dependências externas.
 * Requer Node.js >= 18.
 *
 * Configuração via variáveis de ambiente:
 *   SIENGE_SUBDOMAIN    - subdomínio da sua conta (ex.: "minhaempresa" para minhaempresa.sienge.com.br)
 *   SIENGE_API_USER     - usuário de API (criado no Painel de Integrações do Sienge)
 *   SIENGE_API_PASSWORD - senha do usuário de API
 *   SIENGE_MODE         - "leitura" (padrão): só consultas GET, escrita bloqueada;
 *                         "assistido": escrita exige confirmação explícita (dry-run antes);
 *                         "execucao": escrita direta, sem confirmação (usuários avançados).
 *   SIENGE_LOG          - caminho do log de auditoria .jsonl (padrão: sienge-log.jsonl ao lado deste arquivo);
 *                         defina SIENGE_LOG=off para desativar.
 *
 * Documentação oficial da API: https://api.sienge.com.br/docs/
 */

'use strict';

const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

const SUBDOMAIN = process.env.SIENGE_SUBDOMAIN || '';
const API_USER = process.env.SIENGE_API_USER || '';
const API_PASSWORD = process.env.SIENGE_API_PASSWORD || '';

const BASE_URL = `https://api.sienge.com.br/${SUBDOMAIN}/public/api/v1`;
const BULK_URL = `https://api.sienge.com.br/${SUBDOMAIN}/public/api/bulk-data/v1`;

// Modo de operação: leitura (padrão) | assistido | execucao
const VALID_MODES = ['leitura', 'assistido', 'execucao'];
const MODE = VALID_MODES.includes((process.env.SIENGE_MODE || '').toLowerCase())
  ? (process.env.SIENGE_MODE || '').toLowerCase()
  : 'leitura';

const CONFIRM_PHRASE = 'CONFIRMO ENVIAR AO SIENGE';

// Log de auditoria (.jsonl). SIENGE_LOG=off desativa.
const LOG_PATH =
  process.env.SIENGE_LOG === 'off'
    ? null
    : process.env.SIENGE_LOG || path.join(__dirname, 'sienge-log.jsonl');

function appendLog(entry) {
  if (!LOG_PATH) return;
  try {
    fs.appendFileSync(LOG_PATH, JSON.stringify({ data: new Date().toISOString(), modo: MODE, ...entry }) + '\n');
  } catch {
    /* log nunca derruba o servidor */
  }
}

/** Resume os argumentos para o log sem despejar payloads gigantes. */
function summarizeArgs(args) {
  try {
    const s = JSON.stringify(args);
    return s.length > 800 ? s.slice(0, 800) + '…' : s;
  } catch {
    return '(não serializável)';
  }
}

function authHeader() {
  const token = Buffer.from(`${API_USER}:${API_PASSWORD}`).toString('base64');
  return `Basic ${token}`;
}

function configError() {
  const missing = [];
  if (!SUBDOMAIN) missing.push('SIENGE_SUBDOMAIN');
  if (!API_USER) missing.push('SIENGE_API_USER');
  if (!API_PASSWORD) missing.push('SIENGE_API_PASSWORD');
  if (missing.length === 0) return null;
  return (
    `Configuração incompleta: defina as variáveis de ambiente ${missing.join(', ')}.\n` +
    'O usuário e a senha de API são criados no Sienge em: Painel de Integrações > Usuários de API.\n' +
    'O subdomínio é a primeira parte da URL da sua conta (ex.: "minhaempresa" em minhaempresa.sienge.com.br).'
  );
}

// ---------------------------------------------------------------------------
// Cliente HTTP para a API do Sienge
// ---------------------------------------------------------------------------

/**
 * Faz uma chamada à API do Sienge e devolve um objeto com status e corpo.
 * Nunca lança exceção por erro HTTP: o corpo do erro da API é devolvido
 * para que o assistente possa interpretar e corrigir a chamada.
 */
async function siengeRequest({ method = 'GET', path, query = null, body = null, bulk = false }) {
  const cfgErr = configError();
  if (cfgErr) return { ok: false, status: 0, body: cfgErr };

  const base = bulk ? BULK_URL : BASE_URL;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(base + cleanPath);

  if (query && typeof query === 'object') {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) {
        for (const v of value) url.searchParams.append(key, String(v));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const options = {
    method,
    headers: {
      Authorization: authHeader(),
      Accept: 'application/json',
    },
  };
  if (body !== null && body !== undefined && method !== 'GET') {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (err) {
    return { ok: false, status: 0, body: `Erro de rede ao chamar ${url}: ${err.message}` };
  }

  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : '(resposta vazia)';
  } catch {
    /* mantém texto puro */
  }

  return { ok: response.ok, status: response.status, body: parsed, url: url.toString() };
}

/** Formata o resultado de uma chamada para devolver como texto ao assistente. */
function formatResult(result) {
  const header = result.ok
    ? `HTTP ${result.status} OK`
    : `HTTP ${result.status || 'ERRO'} — a chamada falhou`;
  const bodyText =
    typeof result.body === 'string' ? result.body : JSON.stringify(result.body, null, 2);
  let hint = '';
  if (result.status === 401) {
    hint =
      '\n\nDica: verifique SIENGE_API_USER / SIENGE_API_PASSWORD e se o usuário de API tem acesso a este recurso no Painel de Integrações.';
  } else if (result.status === 403) {
    hint =
      '\n\nDica: o usuário de API não tem permissão para este endpoint. Habilite o recurso no Painel de Integrações do Sienge.';
  } else if (result.status === 404 && result.url) {
    hint =
      '\n\nDica: endpoint ou registro não encontrado. Confira o caminho na documentação (https://api.sienge.com.br/docs/) — a ferramenta sienge_api permite chamar qualquer caminho.';
  } else if (result.status === 429) {
    hint = '\n\nDica: limite de requisições atingido. Aguarde antes de tentar novamente.';
  }
  const urlLine = result.url ? `URL: ${result.url}\n` : '';
  return `${header}\n${urlLine}${bodyText}${hint}`;
}

// ---------------------------------------------------------------------------
// Definição das ferramentas
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: 'listar_solicitacoes_compra',
    description:
      'Lista solicitações de compra (requisições) da conta Sienge, com paginação e filtros. ' +
      'Use para verificar requisições abertas/pendentes. Retorna dados como número, obra, ' +
      'departamento, solicitante, status de autorização e datas.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Quantidade máxima de resultados por página (padrão 50, máximo 200).',
        },
        offset: { type: 'integer', description: 'Deslocamento para paginação (padrão 0).' },
        buildingId: { type: 'integer', description: 'Filtrar pelo código da obra.' },
        filtros: {
          type: 'object',
          description:
            'Filtros adicionais aceitos pelo endpoint GET /purchase-requests (ex.: status, datas). ' +
            'Passados diretamente como parâmetros de query.',
          additionalProperties: true,
        },
      },
    },
    handler: (args) =>
      siengeRequest({
        method: 'GET',
        path: '/purchase-requests',
        query: {
          limit: args.limit ?? 50,
          offset: args.offset ?? 0,
          buildingId: args.buildingId,
          ...(args.filtros || {}),
        },
      }),
  },
  {
    name: 'consultar_solicitacao_compra',
    description:
      'Consulta uma solicitação de compra específica pelo número, incluindo seus itens (insumos, quantidades e unidades).',
    inputSchema: {
      type: 'object',
      properties: {
        purchaseRequestId: { type: 'integer', description: 'Número da solicitação de compra.' },
        incluirItens: {
          type: 'boolean',
          description: 'Se true (padrão), consulta também os itens da solicitação.',
        },
      },
      required: ['purchaseRequestId'],
    },
    handler: async (args) => {
      const main = await siengeRequest({
        method: 'GET',
        path: `/purchase-requests/${args.purchaseRequestId}`,
      });
      if (args.incluirItens === false || !main.ok) return main;
      const items = await siengeRequest({
        method: 'GET',
        path: `/purchase-requests/${args.purchaseRequestId}/items`,
        query: { limit: 200, offset: 0 },
      });
      return {
        ok: main.ok,
        status: main.status,
        url: main.url,
        body: { solicitacao: main.body, itens: items.body },
      };
    },
  },
  {
    name: 'criar_solicitacao_compra',
    write: true,
    resumo: (a) =>
      `Criar solicitação de compra na obra ${a.buildingId}` +
      (a.departmentId ? `, departamento ${a.departmentId}` : '') +
      (a.notes ? `, obs.: "${a.notes}"` : ''),
    description:
      'Cria (abre) uma nova solicitação de compra no Sienge. Atenção: solicitações criadas via API ' +
      'entram como NÃO AUTORIZADAS e passam pelo fluxo interno de autorização. ' +
      'Após criar, use adicionar_itens_solicitacao para incluir os insumos.',
    inputSchema: {
      type: 'object',
      properties: {
        buildingId: { type: 'integer', description: 'Código da obra para a qual será feita a solicitação.' },
        departmentId: { type: 'integer', description: 'Código do departamento (opcional).' },
        requestDate: {
          type: 'string',
          description: 'Data da solicitação no formato yyyy-MM-dd (padrão: hoje).',
        },
        notes: { type: 'string', description: 'Observações da solicitação (opcional).' },
        camposExtras: {
          type: 'object',
          description:
            'Campos adicionais aceitos pelo endpoint POST /purchase-requests, mesclados ao corpo da requisição.',
          additionalProperties: true,
        },
      },
      required: ['buildingId'],
    },
    handler: (args) => {
      const body = {
        buildingId: args.buildingId,
        requestDate: args.requestDate || new Date().toISOString().slice(0, 10),
        ...(args.departmentId !== undefined ? { departmentId: args.departmentId } : {}),
        ...(args.notes ? { notes: args.notes } : {}),
        ...(args.camposExtras || {}),
      };
      return siengeRequest({ method: 'POST', path: '/purchase-requests', body });
    },
  },
  {
    name: 'adicionar_itens_solicitacao',
    write: true,
    resumo: (a) =>
      `Adicionar ${(a.itens || []).length} item(ns) à solicitação ${a.purchaseRequestId}: ` +
      (a.itens || [])
        .map((i) => `produto ${i.productId} × ${i.quantity}${i.unitOfMeasureSymbol ? ' ' + i.unitOfMeasureSymbol : ''}`)
        .join('; '),
    description:
      'Adiciona um ou mais itens (insumos/produtos) a uma solicitação de compra existente. ' +
      'Cada item precisa do código do insumo (productId), quantidade e unidade de medida.',
    inputSchema: {
      type: 'object',
      properties: {
        purchaseRequestId: { type: 'integer', description: 'Número da solicitação de compra.' },
        itens: {
          type: 'array',
          description: 'Lista de itens a incluir.',
          items: {
            type: 'object',
            properties: {
              productId: { type: 'integer', description: 'Código do insumo/produto no Sienge.' },
              quantity: { type: 'number', description: 'Quantidade solicitada.' },
              unitOfMeasureSymbol: {
                type: 'string',
                description: 'Símbolo da unidade de medida (ex.: un, kg, m, m2, sc).',
              },
              detailId: { type: 'integer', description: 'Código do detalhe do insumo (opcional).' },
              trademarkId: { type: 'integer', description: 'Código da marca (opcional).' },
              notes: { type: 'string', description: 'Observação do item (opcional).' },
            },
            required: ['productId', 'quantity'],
            additionalProperties: true,
          },
        },
      },
      required: ['purchaseRequestId', 'itens'],
    },
    handler: async (args) => {
      const results = [];
      for (const item of args.itens) {
        const r = await siengeRequest({
          method: 'POST',
          path: `/purchase-requests/${args.purchaseRequestId}/items`,
          body: item,
        });
        results.push({ item, status: r.status, ok: r.ok, resposta: r.body });
        if (!r.ok) break; // para no primeiro erro para o assistente corrigir
      }
      const allOk = results.every((r) => r.ok);
      return {
        ok: allOk,
        status: allOk ? 200 : results[results.length - 1].status,
        body: results,
      };
    },
  },
  {
    name: 'atribuir_comprador',
    write: true,
    resumo: (a) =>
      `Atribuir itens da solicitação ${a.purchaseRequestId} ao comprador ${a.buyerId}` +
      (a.itens && a.itens.length ? ` (itens: ${a.itens.join(', ')})` : ' (todos os itens)'),
    description:
      'Atribui um comprador aos itens de uma solicitação de compra criando uma cotação de preços ' +
      '(fluxo padrão do Sienge: o comprador assume os itens ao serem incluídos em uma cotação dele). ' +
      'Informe o código do comprador (buyerId) e os itens da solicitação a incluir. ' +
      'Se sua conta usar outro fluxo de distribuição, use a ferramenta sienge_api com o endpoint apropriado.',
    inputSchema: {
      type: 'object',
      properties: {
        buyerId: { type: 'string', description: 'Código/login do comprador no Sienge.' },
        purchaseRequestId: { type: 'integer', description: 'Número da solicitação de compra.' },
        itens: {
          type: 'array',
          description:
            'Números dos itens da solicitação a atribuir. Se omitido, tenta incluir todos os itens da solicitação.',
          items: { type: 'integer' },
        },
        camposExtras: {
          type: 'object',
          description: 'Campos adicionais para o corpo do POST /purchase-quotations.',
          additionalProperties: true,
        },
      },
      required: ['buyerId', 'purchaseRequestId'],
    },
    handler: async (args) => {
      // 1. Cria a cotação vinculada ao comprador
      const quotation = await siengeRequest({
        method: 'POST',
        path: '/purchase-quotations',
        body: { buyerId: args.buyerId, ...(args.camposExtras || {}) },
      });
      if (!quotation.ok) return quotation;

      const quotationId =
        (quotation.body && (quotation.body.id || quotation.body.purchaseQuotationId)) || null;
      if (!quotationId) {
        return {
          ok: true,
          status: quotation.status,
          body: {
            aviso:
              'Cotação criada, mas o ID não veio na resposta. Consulte as cotações recentes e inclua os itens com sienge_api (POST /purchase-quotations/{id}/items).',
            resposta: quotation.body,
          },
        };
      }

      // 2. Descobre os itens, se não informados
      let itemNumbers = args.itens;
      if (!itemNumbers || itemNumbers.length === 0) {
        const items = await siengeRequest({
          method: 'GET',
          path: `/purchase-requests/${args.purchaseRequestId}/items`,
          query: { limit: 200, offset: 0 },
        });
        const list = (items.body && items.body.results) || [];
        itemNumbers = list
          .map((i) => i.itemNumber ?? i.number ?? i.purchaseRequestItemNumber)
          .filter((n) => n !== undefined && n !== null);
      }

      // 3. Inclui cada item da solicitação na cotação do comprador
      const results = [];
      for (const itemNumber of itemNumbers) {
        const r = await siengeRequest({
          method: 'POST',
          path: `/purchase-quotations/${quotationId}/items`,
          body: {
            purchaseRequestId: args.purchaseRequestId,
            purchaseRequestItemNumber: itemNumber,
          },
        });
        results.push({ itemNumber, status: r.status, ok: r.ok, resposta: r.body });
      }
      return {
        ok: results.every((r) => r.ok),
        status: 200,
        body: { cotacaoCriada: quotationId, comprador: args.buyerId, itens: results },
      };
    },
  },
  {
    name: 'buscar_produtos',
    description:
      'Busca produtos/insumos cadastrados no Sienge por descrição ou código. ' +
      'Útil para encontrar o productId antes de adicionar itens a uma solicitação.',
    inputSchema: {
      type: 'object',
      properties: {
        descricao: { type: 'string', description: 'Texto para buscar na descrição do insumo.' },
        productId: { type: 'integer', description: 'Consultar um insumo específico pelo código.' },
        limit: { type: 'integer', description: 'Máximo de resultados (padrão 50).' },
        offset: { type: 'integer', description: 'Deslocamento para paginação.' },
      },
    },
    handler: (args) => {
      if (args.productId) {
        return siengeRequest({ method: 'GET', path: `/products/${args.productId}` });
      }
      return siengeRequest({
        method: 'GET',
        path: '/products',
        query: {
          description: args.descricao,
          limit: args.limit ?? 50,
          offset: args.offset ?? 0,
        },
      });
    },
  },
  {
    name: 'cadastrar_produto',
    write: true,
    resumo: (a) => `Cadastrar novo produto/insumo: "${a.description}"`,
    description:
      'Cadastra um novo produto/insumo no Sienge (POST /products). Informe ao menos a descrição; ' +
      'demais campos (unidade, categoria, etc.) podem ser passados em camposExtras conforme a documentação. ' +
      'Antes de cadastrar, use buscar_produtos para evitar duplicidade.',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'Descrição do produto/insumo.' },
        camposExtras: {
          type: 'object',
          description:
            'Demais campos aceitos pelo endpoint (ex.: unitOfMeasure, categoria). Ver https://api.sienge.com.br/docs/',
          additionalProperties: true,
        },
      },
      required: ['description'],
    },
    handler: (args) =>
      siengeRequest({
        method: 'POST',
        path: '/products',
        body: { description: args.description, ...(args.camposExtras || {}) },
      }),
  },
  {
    name: 'listar_credores',
    description:
      'Lista credores/fornecedores cadastrados no Sienge (GET /creditors). Aceita busca e paginação.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Máximo de resultados (padrão 50).' },
        offset: { type: 'integer', description: 'Deslocamento para paginação.' },
        filtros: {
          type: 'object',
          description: 'Filtros de query aceitos pelo endpoint (ex.: cpf, cnpj, creditorId).',
          additionalProperties: true,
        },
      },
    },
    handler: (args) =>
      siengeRequest({
        method: 'GET',
        path: '/creditors',
        query: { limit: args.limit ?? 50, offset: args.offset ?? 0, ...(args.filtros || {}) },
      }),
  },
  {
    name: 'listar_empreendimentos',
    description:
      'Lista empreendimentos/obras da conta (GET /enterprises). Útil para descobrir o buildingId usado em solicitações de compra.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Máximo de resultados (padrão 50).' },
        offset: { type: 'integer', description: 'Deslocamento para paginação.' },
      },
    },
    handler: (args) =>
      siengeRequest({
        method: 'GET',
        path: '/enterprises',
        query: { limit: args.limit ?? 50, offset: args.offset ?? 0 },
      }),
  },
  {
    name: 'sienge_api',
    resumo: (a) => `Chamada genérica ${(a.method || 'GET').toUpperCase()} ${a.path}` + (a.body ? ` com corpo ${summarizeArgs(a.body)}` : ''),
    description:
      'Acesso genérico a QUALQUER endpoint da API pública do Sienge (v1). Use quando nenhuma ferramenta ' +
      'específica cobrir o que você precisa — pedidos de compra, notas fiscais, contratos, financeiro, ' +
      'estoque, medições, etc. A documentação completa está em https://api.sienge.com.br/docs/. ' +
      'Exemplo: method=GET, path=/purchase-orders, query={"limit":10}.',
    inputSchema: {
      type: 'object',
      properties: {
        method: {
          type: 'string',
          enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
          description: 'Método HTTP.',
        },
        path: {
          type: 'string',
          description: 'Caminho do endpoint após /public/api/v1 (ex.: /purchase-orders).',
        },
        query: {
          type: 'object',
          description: 'Parâmetros de query (opcional).',
          additionalProperties: true,
        },
        body: {
          type: 'object',
          description: 'Corpo JSON da requisição (para POST/PUT/PATCH).',
          additionalProperties: true,
        },
      },
      required: ['method', 'path'],
    },
    handler: (args) =>
      siengeRequest({
        method: args.method,
        path: args.path,
        query: args.query || null,
        body: args.body ?? null,
      }),
  },
  {
    name: 'sienge_bulk_data',
    description:
      'Consulta as APIs Bulk Data do Sienge para extrações de grandes volumes (ex.: /purchase-quotations, ' +
      '/income, /outcome, /building-cost-estimations). Caminho após /public/api/bulk-data/v1. Somente leitura (GET).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Caminho do endpoint bulk-data (ex.: /purchase-quotations).' },
        query: {
          type: 'object',
          description: 'Parâmetros de query (ex.: startDate, endDate no formato yyyy-MM-dd).',
          additionalProperties: true,
        },
      },
      required: ['path'],
    },
    handler: (args) =>
      siengeRequest({ method: 'GET', path: args.path, query: args.query || null, bulk: true }),
  },
];

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

// ---------------------------------------------------------------------------
// Camada de segurança: modos de operação, dry-run e confirmação
// ---------------------------------------------------------------------------

// Ferramentas de escrita ganham o parâmetro "confirmacao" no schema.
for (const t of TOOLS) {
  if (t.write || t.name === 'sienge_api') {
    t.inputSchema.properties.confirmacao = {
      type: 'string',
      description:
        `Obrigatório no modo assistido para operações de ESCRITA: repita exatamente "${CONFIRM_PHRASE}" ` +
        'após o usuário aprovar o resumo do dry-run. Sem isso, a ferramenta apenas simula (nada é enviado).',
    };
  }
}

/** Uma chamada é de escrita se a ferramenta grava no Sienge (ou sienge_api com método != GET). */
function isWriteCall(tool, args) {
  if (tool.write) return true;
  if (tool.name === 'sienge_api') return String(args.method || 'GET').toUpperCase() !== 'GET';
  return false;
}

/** Monta a resposta de dry-run (simulação) para o modo assistido. */
function dryRunResponse(tool, args) {
  const resumo = typeof tool.resumo === 'function' ? tool.resumo(args) : tool.name;
  return (
    `🔒 SIMULAÇÃO (dry-run) — NADA foi enviado ao Sienge.\n\n` +
    `Ação pretendida: ${resumo}\n` +
    `Ferramenta: ${tool.name}\n` +
    `Argumentos completos:\n${JSON.stringify(args, null, 2)}\n\n` +
    `Para executar de verdade: mostre este resumo ao usuário e, se ele aprovar, ` +
    `chame a ferramenta novamente incluindo o parâmetro confirmacao="${CONFIRM_PHRASE}".`
  );
}

/** Mensagem de bloqueio no modo leitura. */
function readOnlyBlockedResponse(tool, args) {
  const resumo = typeof tool.resumo === 'function' ? tool.resumo(args) : tool.name;
  return (
    `⛔ Operação de ESCRITA bloqueada — o conector está no modo LEITURA (padrão do piloto).\n\n` +
    `Ação solicitada: ${resumo}\n\n` +
    `Neste modo só são permitidas consultas (listar, buscar, extrair relatórios). ` +
    `Para habilitar escrita com confirmação, defina SIENGE_MODE=assistido na configuração do conector e reinicie o Claude.`
  );
}

// ---------------------------------------------------------------------------
// Protocolo MCP (JSON-RPC 2.0 sobre stdio, mensagens delimitadas por \n)
// ---------------------------------------------------------------------------

const SERVER_INFO = { name: 'sienge-mcp-connector', version: '1.1.0' };

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  switch (method) {
    case 'initialize':
      reply(id, {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          `Conector da conta Sienge — MODO ATUAL: ${MODE.toUpperCase()}. ` +
          (MODE === 'leitura'
            ? 'Somente consultas: operações de escrita são bloqueadas pelo servidor. '
            : MODE === 'assistido'
              ? `Escritas exigem dry-run: a primeira chamada devolve uma simulação; mostre o resumo ao usuário e, se aprovado, repita com confirmacao="${CONFIRM_PHRASE}". `
              : 'Escrita direta habilitada (modo execução). ') +
          'Ferramentas específicas cobrem solicitações de compra, compradores e produtos; ' +
          'a ferramenta sienge_api dá acesso a qualquer outro endpoint documentado em ' +
          'https://api.sienge.com.br/docs/. Em caso de erro 4xx, leia a mensagem da API e ajuste os campos. ' +
          'Todas as chamadas são registradas em log de auditoria local.',
      });
      break;

    case 'ping':
      reply(id, {});
      break;

    case 'tools/list':
      reply(id, {
        tools: TOOLS.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
        })),
      });
      break;

    case 'tools/call': {
      const tool = TOOL_MAP.get(params && params.name);
      if (!tool) {
        replyError(id, -32602, `Ferramenta desconhecida: ${params && params.name}`);
        break;
      }
      const rawArgs = (params && params.arguments) || {};
      const { confirmacao, ...args } = rawArgs;
      const escrita = isWriteCall(tool, args);
      const inicio = Date.now();

      // Modo leitura: escrita sempre bloqueada.
      if (escrita && MODE === 'leitura') {
        appendLog({ ferramenta: tool.name, escrita: true, resultado: 'bloqueado_modo_leitura', args: summarizeArgs(args) });
        reply(id, { content: [{ type: 'text', text: readOnlyBlockedResponse(tool, args) }], isError: true });
        break;
      }

      // Modo assistido: escrita sem confirmação vira dry-run (simulação).
      if (escrita && MODE === 'assistido' && confirmacao !== CONFIRM_PHRASE) {
        appendLog({ ferramenta: tool.name, escrita: true, resultado: 'dry_run', args: summarizeArgs(args) });
        reply(id, { content: [{ type: 'text', text: dryRunResponse(tool, args) }], isError: false });
        break;
      }

      try {
        const result = await tool.handler(args);
        appendLog({
          ferramenta: tool.name,
          escrita,
          confirmado: escrita ? confirmacao === CONFIRM_PHRASE : undefined,
          resultado: result.ok ? 'sucesso' : 'erro',
          status: result.status,
          duracao_ms: Date.now() - inicio,
          args: summarizeArgs(args),
        });
        reply(id, {
          content: [{ type: 'text', text: formatResult(result) }],
          isError: !result.ok,
        });
      } catch (err) {
        appendLog({ ferramenta: tool.name, escrita, resultado: 'excecao', erro: err.message, duracao_ms: Date.now() - inicio });
        reply(id, {
          content: [{ type: 'text', text: `Erro interno na ferramenta: ${err.message}` }],
          isError: true,
        });
      }
      break;
    }

    default:
      if (id !== undefined && id !== null) {
        replyError(id, -32601, `Método não suportado: ${method}`);
      }
      // Notificações (sem id), como notifications/initialized, são ignoradas.
  }
}

function main() {
  let pending = 0;
  let stdinClosed = false;

  const maybeExit = () => {
    if (stdinClosed && pending === 0) process.exit(0);
  };

  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return; // ignora linhas que não são JSON
    }
    pending++;
    handleRequest(msg)
      .catch((err) => {
        if (msg.id !== undefined && msg.id !== null) {
          replyError(msg.id, -32603, `Erro interno: ${err.message}`);
        }
      })
      .finally(() => {
        pending--;
        maybeExit();
      });
  });
  rl.on('close', () => {
    stdinClosed = true;
    maybeExit();
  });
}

main();
// v1.1 — modos leitura/assistido/execucao + dry-run + log de auditoria
