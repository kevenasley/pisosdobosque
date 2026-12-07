# Google Ads — Cloudflare Pages

Integração somente leitura de Google Ads. Meta permanece independente. Não existe integração GA4 neste módulo.

## Variáveis em Cloudflare Pages

Em **Workers & Pages → projeto → Settings → Variables and Secrets**, configure para o ambiente de produção (e preview, se desejado):

- **GOOGLE_ADS_SERVICE_ACCOUNT_JSON**: segredo obrigatório contendo o JSON completo baixado da service account. Não cole em chat, repositório, `.env` versionado ou logs.
- **GOOGLE_ADS_CUSTOMER_ID**: opcional. Padrão `3619258295` (Pisos do Bosque). Aceita ID com hífens, normalizado no servidor.
- **GOOGLE_ADS_LOGIN_CUSTOMER_ID**: opcional. Apenas o ID do administrador/MCC pelo qual a service account acessa a conta. Omitir para acesso direto.

Não configure developer token: ele foi descontinuado e não é enviado por esta integração.

## Google Cloud e Google Ads

1. Selecione/crie o projeto Google Cloud que vai possuir a service account e o acesso à API.
2. Habilite **Google Ads API** na biblioteca de APIs desse projeto.
3. Na página **Google Ads API → Overview**, solicite o nível **Explorer** ou superior. Test access não permite consultar esta conta de produção. Explorer permite até 2.880 operações/dia, sujeito às regras do Google.
4. Em **IAM & Admin → Service Accounts**, crie uma service account para relatórios. Não precisa atribuir Owner/Editor do projeto para ler anúncios.
5. Abra a service account, **Keys → Add key → Create new key → JSON**. Se a organização bloquear chaves, o administrador precisa autorizar esse método; não enfraqueça a política sem aprovação. Guarde o arquivo com segurança.
6. Na conta Google Ads **361-925-8295**, vá a **Admin → Access and security** e adicione o endereço `client_email` da service account com acesso **Read-only / Somente leitura**. Isso concede acesso à conta de anúncios; permissões IAM no Google Cloud não substituem esse passo.
7. Se o acesso for por um MCC, adicione o e-mail com somente leitura no administrador vinculado e configure `GOOGLE_ADS_LOGIN_CUSTOMER_ID` com esse MCC. Não preencher esse campo para acesso direto. O customer alvo continua sendo `3619258295`.
8. Salve o JSON completo como segredo no Cloudflare Pages. Não é necessário consentimento OAuth interativo ou impersonação de usuário: a função assina JWT RS256 e troca por um token de acesso usando o scope `adwords`.
9. Depois das verificações e aprovação do usuário, realize um novo deploy no Cloudflare Pages para que a função e as variáveis sejam aplicadas. Esta implementação não executa deploy.
10. Valide `GET /api/google-ads/dashboard?preset=last_7_days`. Confirme `success`, conta, moeda, fuso, datas, totais e campanhas, comparando com o Google Ads no mesmo intervalo. Valide também período personalizado e atualização/exportação da aba Google. A configuração real não pode ser confirmada sem essas credenciais e o deploy aprovado.

Documentação oficial:

- https://developers.google.com/google-ads/api/docs/oauth/service-accounts
- https://developers.google.com/google-ads/api/docs/api-policy/developer-token
- https://developers.google.com/google-ads/api/docs/api-policy/access-levels
- https://developers.google.com/google-ads/api/rest/common/search
- https://developers.google.com/google-ads/api/reference/rpc/v26/DateRangeErrorEnum.DateRangeError

## Contrato e limites

`GET /api/google-ads/dashboard?preset=...` aceita `today`, `yesterday`, `last_7_days`, `last_14_days`, `last_30_days`, `this_month`, `last_month`, `maximum`, `custom`. Para custom: `from=YYYY-MM-DD&to=YYYY-MM-DD`. Datas são interpretadas no fuso da conta e todos os relatórios terminam em ontem nesse fuso; `today` é apenas um alias legado de `yesterday` e não consulta o dia atual. No primeiro dia do mês, `this_month` informa que ainda não há dia completo. Histórico diário: janela móvel conservadora de até 37 meses. Comparação anterior tem duração igual; é omitida para máximo ou quando excede a retenção.

Resposta: `success`, `generated_at`, `customer_id`, `currency_code`, `period`, `previous_period`, `totals`, `comparison`, `daily`, `campaigns`. Campanhas incluem série diária e comparação quando houver base anterior. O resumo usa investimento, `all_conversions`, custo por todas as conversões e `interactions`; conversões padrão, impressões, cliques, CTR, CPC, valor e ROAS permanecem nos dados técnicos. Interações não representam pessoas únicas. CTR é percentual (0–100); ROAS é multiplicador. Custo e CPC em moeda da conta; valores indefinidos são `null`, não zero fictício. Conversões podem ser fracionárias. Custos micros são somados antes de converter; proporções são recalculadas sobre totais, não somadas. Todos os batches de SearchStream são consumidos. Duplicatas, respostas grandes (32 MiB / 100 mil linhas) ou falhas retornam erro em vez de um relatório parcial. Cada consulta externa tem timeout de 25s, sem retries automáticos.

Cache Google separado: React Query e sessionStorage, validade de cinco minutos. Atualizar ignora o cache. Em falha após consulta válida, os dados anteriores ficam identificados e com o horário original. Novos períodos não mostram números do período anterior. PDF usa impressão do navegador, independente do relatório Meta.

O endpoint rejeita parâmetros desconhecidos, customer arbitrário, query GAQL externa e métodos de escrita. Somente SELECT é enviado ao Google. Credenciais, JWT, access token e corpos brutos de erro nunca são retornados ou registrados. Erros incluem um código controlado, mensagem segura e status HTTP do provedor quando disponível.

O `/painel` já é público neste projeto; esta função segue esse acesso e disponibiliza métricas agregadas da conta configurada, sem dados individuais de leads. Caso os resultados precisem ser privados, proteja `/painel` e `/api/google-ads/*` com Cloudflare Access antes de publicar; esta tarefa não modifica a autenticação existente nem a Meta.
