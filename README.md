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
| `MAGNATA_API_KEY` | (opcional) Chave do cérebro de conversa do MAGNATA (Groq), só no servidor. Sem ela o app não quebra: o MAGNATA responde o financeiro e diz que o cérebro não foi ligado. Cliente nunca cola chave. |
| `MAGNATA_MODEL` | (opcional) Modelo de texto do MAGNATA |
| `MAGNATA_VISION_MODEL` | (opcional) Modelo que lê foto/print anexado |
| `OPEN_FINANCE_PROVIDER_NAME` | (opcional) Provedor autorizado de Open Finance contratado pelo dono |
| `OPEN_FINANCE_CONNECT_URL` | (opcional) URL HTTPS de consentimento do provedor. Sem ela, o botão de conectar banco explica honestamente e não finge conexão. Senha bancária nunca passa pelo FinanceLab. |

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
