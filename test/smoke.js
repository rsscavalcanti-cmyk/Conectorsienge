#!/usr/bin/env node
/**
 * Teste de fumaça do conector MCP do Sienge.
 * Sobe o servidor via stdio e valida initialize, tools/list e tools/call.
 * Não requer credenciais reais nem acesso à rede.
 */

'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');

function runSession(messages, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const responses = [];
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
      if (responses.length >= messages.filter((m) => m.id !== undefined).length) {
        child.kill();
        resolve(responses);
      }
    });
    child.on('error', reject);
    setTimeout(() => {
      child.kill();
      reject(new Error(`Timeout: recebidas ${responses.length} respostas`));
    }, 10000);
    for (const msg of messages) child.stdin.write(JSON.stringify(msg) + '\n');
  });
}

function assert(cond, label) {
  if (!cond) {
    console.error(`FALHOU: ${label}`);
    process.exitCode = 1;
  } else {
    console.log(`ok: ${label}`);
  }
}

async function main() {
  const responses = await runSession(
    [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'smoke-test', version: '0.0.1' },
        },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'listar_solicitacoes_compra', arguments: {} },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'ferramenta_inexistente', arguments: {} },
      },
    ],
    { SIENGE_SUBDOMAIN: '', SIENGE_API_USER: '', SIENGE_API_PASSWORD: '' }
  );

  const byId = new Map(responses.map((r) => [r.id, r]));

  const init = byId.get(1);
  assert(init && init.result && init.result.serverInfo.name === 'sienge-mcp-connector', 'initialize responde com serverInfo');
  assert(init && init.result.capabilities && 'tools' in init.result.capabilities, 'initialize anuncia capability tools');

  const list = byId.get(2);
  const tools = (list && list.result && list.result.tools) || [];
  assert(tools.length >= 11, `tools/list retorna as ferramentas (${tools.length} encontradas)`);
  const names = tools.map((t) => t.name);
  for (const expected of [
    'listar_solicitacoes_compra',
    'criar_solicitacao_compra',
    'atribuir_comprador',
    'cadastrar_produto',
    'sienge_api',
  ]) {
    assert(names.includes(expected), `ferramenta ${expected} presente`);
  }
  assert(
    tools.every((t) => t.inputSchema && t.inputSchema.type === 'object'),
    'todas as ferramentas têm inputSchema válido'
  );

  const call = byId.get(3);
  const text = call && call.result && call.result.content[0].text;
  assert(call && call.result.isError === true, 'tools/call sem credenciais retorna isError');
  assert(text && text.includes('SIENGE_SUBDOMAIN'), 'mensagem orienta configurar variáveis de ambiente');

  const unknown = byId.get(4);
  assert(unknown && unknown.error && unknown.error.code === -32602, 'ferramenta desconhecida retorna erro JSON-RPC');

  console.log(process.exitCode ? '\nTESTE FALHOU' : '\nTodos os testes passaram.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
