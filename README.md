# Saúde Total

App pessoal de acompanhamento de saúde: refeições (com estimativa de macros por IA, via foto ou descrição), treinos, medidas corporais e metas recalculáveis.

## Como funciona
- **Dados**: salvos no `localStorage` do navegador — ficam só no aparelho onde você usa o app, sem conta, sem sincronização entre dispositivos.
- **IA (estimativa de macros)**: a função em `/api/estimate.js` roda no servidor do Vercel e chama a API da Anthropic usando a variável de ambiente `ANTHROPIC_API_KEY`. A chave nunca fica exposta no navegador.

## Deploy no Vercel — resumo
1. Suba esta pasta para um repositório no GitHub.
2. Em vercel.com → **Add New → Project** → importe o repositório.
3. Em **Settings → Environment Variables**, adicione `ANTHROPIC_API_KEY` com sua chave de `console.anthropic.com`.
4. Deploy.

Passo a passo completo (incluindo como pegar a chave) foi enviado junto com este pacote de arquivos.

## Estrutura
```
index.html      → interface do app
style.css       → estilos
app.js          → toda a lógica (armazenamento, telas, cálculos)
api/estimate.js → função serverless que fala com a Anthropic
package.json    → metadados do projeto
```

## Limitação a saber
A estimativa de macros por IA é uma aproximação — trate como referência prática, não como medição de laboratório.
