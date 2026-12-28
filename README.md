# FinanceLab

Aplicativo de orçamento pessoal em português: entradas, saídas, categorias, metas de poupança e saldo mensal.

## Persistência e contas

- Cadastro e login por e-mail e senha com Better Auth.
- PostgreSQL/Neon para guardar lançamentos e metas por conta.
- Todas as consultas e alterações financeiras são autenticadas e filtradas pelo ID verificado da sessão no servidor.
- Conta nova começa **tudo zerado** (saldo, entradas, saídas e meta em zero, sem valores demonstrativos). Lançamentos demonstrativos antigos (`seed-*`) nunca são importados para uma conta. Se o aparelho tiver lançamento real local, o app pergunta se deseja importar ou começar do zero.
- O navegador mantém uma cópia local para a interface, mas o banco da conta é a fonte de sincronização entre dispositivos.

## Configuração de produção na Vercel

Este repositório não provisiona um banco Neon automaticamente. Antes de publicar, crie um projeto PostgreSQL no Neon e cadastre estas variáveis no projeto Vercel (Production, Preview e Development conforme necessário):

| Variável | Valor |
|---|---|
| `DATABASE_URL` | String de conexão PostgreSQL do Neon, preferencialmente pooled |
| `BETTER_AUTH_SECRET` | Segredo aleatório forte, único para esta aplicação (32 bytes ou mais) |
| `BETTER_AUTH_URL` | URL pública HTTPS do app, por exemplo `https://seu-dominio.vercel.app` |
| `VITE_AUTH_ENABLED` | `true` |
| `MAGNATA_API_KEY` | (opcional) Chave do cérebro de conversa do MAGNATA (Groq), só na Vercel, nunca no chat/código. Sem ela o app não quebra e o cliente não vê mensagem técnica: o MAGNATA responde financeiro, loja e fiado localmente. Cliente nunca cola chave. |
| `MAGNATA_MODEL` | (opcional) Modelo de texto do MAGNATA (padrão `openai/gpt-oss-120b`; o antigo llama-3.3 foi desligado no Groq) |
| `MAGNATA_VISION_MODEL` | (opcional) Modelo que lê foto/print anexado (padrão `qwen/qwen3.8-27b`, visão vigente no Groq; llama-4-scout foi desligado) |
| `MAGNATA_TTS_MODEL` | (opcional) Modelo da voz grave de resposta gerada no servidor (padrão `canopylabs/orpheus-v1-english`, Groq, mesma chave; playai-tts foi desligado). O Orpheus só aceita WAV e até 200 caracteres por pedido — o servidor quebra a resposta em pedaços e toca em sequência. Se a Groq recusar, pode faltar aceitar os termos do modelo uma vez no console da Groq (ação do dono da conta); a falha fica no log do servidor e o app avisa que a resposta ficou escrita. |
| `MAGNATA_TTS_VOICE` | (opcional) Voz masculina grave do TTS (padrão `troy`). Saudação pré-gravada em `public/voz/` com pt-BR-AntonioNeural -6Hz/+18% (voz brasileira grave e clara aprovada por Paulo, acelerada só para 1,2x; resposta dinâmica toca a 1,2x com timbre preservado; trocar com `scripts/gerar-voz-magnata.py`) |
| `MALVO_CLIENT_ID` | (Open Finance) Client ID da Malvo, só na Vercel, nunca no chat |
| `MALVO_CLIENT_SECRET` | (Open Finance) Client Secret da Malvo, só na Vercel, nunca no chat |
| `MALVO_WEBHOOK_SECRET` | (recomendado) Segredo do header `x-malvo-webhook-secret` do webhook `/api/malvo/webhook` |
| `MALVO_SANDBOX` | `1` mostra conectores sandbox da Malvo para teste sem conta real |
| `APP_URL` | URL pública do app (monta a URL do webhook da Malvo) |

`DATABASE_URL` precisa estar disponível durante o build, pois `npm run build` aplica as migrações. As migrações `0001_auth.sql`, `0002_budget.sql` e `0003_magnata.sql` e `0004_open_finance.sql` criam as tabelas de autenticação, orçamento, memória do MAGNATA e conexões Open Finance. O `build:vercel` roda `db:migrate` ao final (sem `DATABASE_URL`, ele pula). Não coloque credenciais no código, no Git ou em variáveis `VITE_`.

Se `DATABASE_URL` não estiver configurada, o banco de desenvolvimento usa PGLite em memória. Isso serve para desenvolvimento local, **não** para produção: os dados não são duráveis em funções serverless. Não publique uma instância de produção sem Neon configurado.

## Desenvolvimento local

```bash
npm ci
npm run dev
```

Abra `http://localhost:8080`. Para usar cadastro/login e persistência fora de uma sessão de desenvolvimento, configure um PostgreSQL e as variáveis acima no ambiente local, sem versionar arquivos `.env`.

## Web e desktop

O app é responsivo e mantém a instalação PWA. Em desktop, abra o endereço HTTPS publicado no Chrome ou Edge e use a opção de instalar aplicativo. Em Android, navegadores compatíveis também podem instalar a PWA.

## Android e iOS com Capacitor

O app usa rotas e funções de servidor; portanto, o WebView nativo deve carregar a versão HTTPS publicada para que login e sincronização com o Neon funcionem. Defina `CAPACITOR_SERVER_URL` com a URL HTTPS do FinanceLab antes de sincronizar as plataformas.

```bash
npm install @capacitor/android@^9.2.0 @capacitor/ios@^9.2.0
npm run build
CAPACITOR_SERVER_URL=https://seu-dominio.vercel.app npx cap add android
CAPACITOR_SERVER_URL=https://seu-dominio.vercel.app npx cap sync android
npx cap open android
```

Para iOS, em um Mac com Xcode instalado:

```bash
CAPACITOR_SERVER_URL=https://seu-dominio.vercel.app npx cap add ios
CAPACITOR_SERVER_URL=https://seu-dominio.vercel.app npx cap sync ios
npx cap open ios
```

O pacote iOS não pode ser compilado no Kali Linux: a compilação e assinatura finais exigem macOS/Xcode. O Android exige Android Studio/SDK. Os projetos nativos são gerados localmente pelos comandos do Capacitor.

## Segurança

- Nunca compartilhe `DATABASE_URL`, `BETTER_AUTH_SECRET` ou tokens.
- Não desative a autenticação em produção.
- As funções de servidor validam os dados recebidos e usam `authMiddleware`; o cliente nunca escolhe o `user_id`.

## MAGNATA, loja e Open Finance (28/12/2026)

- MAGNATA flutuante no espaço preto, voz masculina grave, entra em ligação
  falando (primeiro toque ativa se o navegador bloquear), texto inibe a voz,
  enxerga a tela/números atuais e avisa proativamente (fiado vencido, estoque
  baixo, gasto acima da entrada, produto parado).
- Loja MEI: câmera lê QR/código de barras (ou digita o código), cadastro com
  custo/preço/estoque e aviso de margem/prejuízo — também por voz/texto:
  "cadastra produto X custo 6,50 preço 10 estoque 12". Venda baixa estoque e
  gera QR Pix na chave do próprio usuário. Relatório do dia incluído.
- Caderneta de fiado MEI/PF: quem deve, quanto, desde quando e prazo;
  cobrança educada por link do WhatsApp pronto + Pix direto na chave do
  usuário. Nada é enviado sem o usuário confirmar; o FinanceLab nunca
  segura dinheiro.
- Open Finance via Malvo (~R$ 4/consentimento/mês, confirmar contrato):
  consentimento no banco, revogável no app (Desconectar) ou no banco,
  importação de saldos/transações sem duplicar, MAGNATA só lê. Cliente
  conectou e usou: a cobrança do consentimento do mês fica registrada em
  `consent_billing_events` (estrutura de assinatura em `user_subscriptions`;
  cobrar de verdade exige gateway contratado — nenhum é fingido).
  Sem as chaves da Malvo, o app não quebra nem finge conexão.
