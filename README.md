[![MseeP.ai Security Assessment Badge](https://mseep.net/pr/rsscavalcanti-cmyk-conectorsienge-badge.png)](https://mseep.ai/app/rsscavalcanti-cmyk-conectorsienge)

# Conector Sienge para IA (MCP)

Servidor **MCP (Model Context Protocol)** que conecta o **Claude** (Claude Code, Claude Desktop ou qualquer cliente MCP) à sua conta do **Sienge Plataforma**.

Com ele, você conversa com a IA e ela executa ações reais na sua conta:

- 🔎 **Verificar requisições abertas** — lista e consulta solicitações de compra, com filtros e itens;
- ➕ **Abrir requisições** — cria solicitações de compra e adiciona itens (insumos, quantidades, unidades);
- 👤 **Atribuir para compradores** — direciona itens de solicitações para um comprador via cotação de preços;
- 📦 **Cadastrar e buscar produtos** — consulta insumos existentes e cadastra novos;
- 🏗️ **Explorar toda a conta** — a ferramenta genérica `sienge_api` chama **qualquer endpoint** da API pública do Sienge (pedidos de compra, financeiro, estoque, contratos, medições…), e a `sienge_bulk_data` faz extrações de grandes volumes.

Sem dependências externas: só precisa de **Node.js 18+**.

> 🆕 **v1.1** — modos de operação (leitura / assistido / execução), dry-run com confirmação explícita para escritas e log de auditoria local. Veja [Modos de operação e segurança](#modos-de-operação-e-segurança).

---

## 1. Pré-requisitos no Sienge

A API do Sienge **não usa seu login normal**. É preciso criar um usuário de API:

1. Acesse o Sienge como administrador;
2. Vá ao **Painel de Integrações** e crie um **usuário de API** (guia: [Como criar usuários de API?](https://ajuda.sienge.com.br/support/solutions/articles/153000200929));
3. Conceda a esse usuário acesso aos módulos que deseja usar (Compras, Insumos, etc. — [Como configurar uma API?](https://ajuda.sienge.com.br/support/solutions/articles/153000200928));
4. Anote:
   - **Subdomínio** da conta: se sua URL é `https://minhaempresa.sienge.com.br`, o subdomínio é `minhaempresa`;
   - **Usuário de API** e **senha**.

> ⚠️ Disponível apenas para contas Sienge na nuvem (Data Center). Contas com servidor local não têm API pública.

## 2. Instalação

```bash
git clone https://github.com/rsscavalcanti-cmyk/Conectorsienge.git
cd Conectorsienge
```

Não há `npm install` — o conector não tem dependências.

## 3. Configuração no Claude

### Claude Code (terminal)

```bash
claude mcp add sienge \
  --env SIENGE_SUBDOMAIN=minhaempresa \
  --env SIENGE_API_USER=usuario-api \
  --env SIENGE_API_PASSWORD=sua-senha \
  --env SIENGE_MODE=leitura \
  -- node /caminho/para/Conectorsienge/server.js
```

### Claude Desktop

Adicione ao arquivo de configuração (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "sienge": {
      "command": "node",
      "args": ["/caminho/para/Conectorsienge/server.js"],
      "env": {
        "SIENGE_SUBDOMAIN": "minhaempresa",
        "SIENGE_API_USER": "usuario-api",
        "SIENGE_API_PASSWORD": "sua-senha",
        "SIENGE_MODE": "leitura"
      }
    }
  }
}
```

### Projeto com `.mcp.json`

Copie `.mcp.json.example` para `.mcp.json` na raiz do seu projeto e preencha as variáveis.

> 🔒 **Nunca** faça commit da senha. Use variáveis de ambiente ou arquivos fora do controle de versão.

## Modos de operação e segurança

O conector nasce travado no modo mais seguro. Controle pela variável `SIENGE_MODE`:

| Modo | Comportamento |
|---|---|
| `leitura` *(padrão)* | Só consultas (GET). Qualquer operação de escrita é **bloqueada pelo servidor**, mesmo que a IA tente. |
| `assistido` | Escritas passam por **dry-run**: a primeira chamada devolve uma simulação legível ("Criar solicitação na obra 12 com os itens…") sem enviar nada. Só executa se a IA repetir a chamada com `confirmacao="CONFIRMO ENVIAR AO SIENGE"` — ou seja, depois que o usuário aprovar o resumo. |
| `execucao` | Escrita direta, sem confirmação. Apenas para usuários avançados. |

**Log de auditoria**: toda chamada (consulta, simulação, bloqueio ou escrita) é registrada em `sienge-log.jsonl` ao lado do `server.js` — data, ferramenta, modo, resultado, status HTTP e duração. Defina `SIENGE_LOG` para mudar o caminho ou `SIENGE_LOG=off` para desativar.

Recomendação de adoção: comece em `leitura`, meça o uso, e suba para `assistido` quando o fluxo estiver validado.

## 4. Ferramentas disponíveis

| Ferramenta | O que faz |
|---|---|
| `listar_solicitacoes_compra` | Lista solicitações de compra com paginação e filtros (obra, status…) |
| `consultar_solicitacao_compra` | Detalha uma solicitação e seus itens |
| `criar_solicitacao_compra` | Abre uma nova solicitação de compra |
| `adicionar_itens_solicitacao` | Inclui insumos/quantidades em uma solicitação |
| `atribuir_comprador` | Atribui itens de uma solicitação a um comprador (via cotação) |
| `buscar_produtos` | Busca insumos por descrição ou código |
| `cadastrar_produto` | Cadastra um novo produto/insumo |
| `listar_credores` | Lista fornecedores/credores |
| `listar_empreendimentos` | Lista obras/empreendimentos (para descobrir o `buildingId`) |
| `sienge_api` | **Qualquer endpoint** da API v1 (GET/POST/PUT/PATCH/DELETE) |
| `sienge_bulk_data` | Extrações em massa (bulk-data v1, somente leitura) |

## 5. Exemplos de conversas com a IA

- *"Liste as solicitações de compra abertas da obra 12."*
- *"Abra uma solicitação de compra para a obra 12 com 50 sacos de cimento CP-II e 200 m de cabo 2,5mm."*
- *"Atribua os itens da solicitação 3451 ao comprador JOAO."*
- *"Cadastre o produto 'Disjuntor bipolar 40A DIN' e depois adicione 10 unidades na solicitação 3451."*
- *"Quais pedidos de compra foram emitidos este mês? Use a API de purchase-orders."*
- *"Extraia todas as cotações de junho via bulk data e resuma por comprador."*

## 6. Como funciona

- Autenticação: **HTTP Basic** com o usuário de API (`usuario:senha` em Base64), conforme a [documentação oficial](https://api.sienge.com.br/docs/);
- URL base: `https://api.sienge.com.br/{subdominio}/public/api/v1`;
- Bulk data: `https://api.sienge.com.br/{subdominio}/public/api/bulk-data/v1`;
- Erros da API são devolvidos por inteiro à IA, que lê a mensagem e corrige a chamada sozinha (campos obrigatórios, permissões, etc.).

### Observações importantes

- Solicitações criadas via API entram como **não autorizadas** e seguem o fluxo interno de aprovação da sua conta ([referência](https://ajuda.sienge.com.br/support/solutions/articles/153000226969));
- O usuário de API precisa ter cada recurso **habilitado no Painel de Integrações** — erros `403` geralmente significam permissão faltando;
- A API tem **limite de requisições**; erros `429` indicam que é preciso aguardar;
- Os nomes exatos de campos de cada endpoint estão na [documentação oficial da API](https://api.sienge.com.br/docs/) — a IA pode usar `sienge_api` para explorar qualquer um deles.

## 7. Teste rápido

```bash
SIENGE_SUBDOMAIN=minhaempresa \
SIENGE_API_USER=usuario-api \
SIENGE_API_PASSWORD=sua-senha \
npm test
```

O teste verifica o protocolo MCP (initialize, tools/list, tools/call) sem precisar de credenciais reais — e, se houver credenciais válidas, você pode pedir à IA para listar solicitações como primeiro teste de ponta a ponta.

## Licença

MIT
