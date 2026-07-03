# Changelog

## 1.1.0 — 2026-07-03

### Segurança e operação

- **Modos de operação** via `SIENGE_MODE`: `leitura` (padrão — escrita bloqueada pelo servidor), `assistido` (escrita só com confirmação explícita) e `execucao` (escrita direta).
- **Dry-run**: no modo assistido, operações de escrita devolvem uma simulação legível do que seria enviado; a execução real exige o parâmetro `confirmacao="CONFIRMO ENVIAR AO SIENGE"`.
- **Log de auditoria** em `sienge-log.jsonl` (configurável via `SIENGE_LOG`): data, ferramenta, modo, resultado, status HTTP e duração de cada chamada.
- Resumos legíveis por ferramenta de escrita (ex.: "Adicionar 1 item à solicitação 3451: produto 88 × 10 un").
- `initialize` agora anuncia o modo ativo nas instruções ao cliente MCP.

## 1.0.0

- Versão inicial: 11 ferramentas (solicitações de compra, itens, compradores via cotação, produtos, credores, obras, `sienge_api` genérica e `sienge_bulk_data`), protocolo MCP via stdio, sem dependências.
