# NewFlow API

API do NewFlow em NestJS, Prisma e PostgreSQL (Neon). A interface fica no repositório `NewFlowDev`.

## Desenvolvimento

Requer Node 22 ou mais recente e um PostgreSQL.

1. Copie `.env.example` para `.env` e preencha as variáveis obrigatórias.
   O `JWT_SECRET` precisa ser aleatório: `openssl rand -hex 32`.
2. Instale, crie as tabelas e o primeiro administrador:

```bash
npm ci
npm run prisma:deploy
npm run seed        # exige SEED_ADMIN_PASSWORD; o e-mail padrão é admin@newflow.local
npm run start:dev
```

A API responde em `http://localhost:3000/api`, e `GET /api/health` informa se ela e o banco estão no ar.

## Testes

```bash
npm run typecheck
npm test                                   # regras, sem banco
TEST_DATABASE_URL=postgresql://... npm run test:api
```

O `test:api` grava dados. Use sempre um banco descartável, já migrado com `prisma:deploy`.

## Publicação

1. Faça um backup do banco.
2. Confira a situação das migrations com `npx prisma migrate status`.
   Se o banco foi criado com `prisma db push`, as tabelas existem mas as migrations não estão registradas.
   Marque como aplicadas **somente** as que já estão de fato no banco, uma a uma:
   `npx prisma migrate resolve --applied 0_existing_database_baseline`.
3. Aplique as pendentes com `npm run prisma:deploy`. Não use `prisma db push` em produção.
4. Gere a imagem. Em um banco novo, crie as tabelas e o primeiro administrador com ela mesma
   (o `seed:prod` exige `SEED_ADMIN_EMAIL` e `SEED_ADMIN_PASSWORD` no `.env`). Depois, suba a API:

```bash
docker build -t newflow-api .
docker run --rm --env-file .env newflow-api npm run prisma:deploy
docker run --rm --env-file .env newflow-api npm run seed:prod
docker run --env-file .env -p 3000:3000 -v newflow-uploads:/data/uploads newflow-api
```

Sem Docker: `npm ci && npm run build && NODE_ENV=production npm run start:prod`.
Em um banco novo, rode `npm run seed:prod` depois do build, antes de iniciar.

O `--env-file` do Docker não remove aspas: escreva os valores sem elas nesse arquivo.

### Configuração

Todas as variáveis estão em `.env.example`. As que costumam faltar em produção:

- `CORS_ORIGIN`: endereço público da interface.
- `TRUST_PROXY_HOPS`: número de proxies na frente da API. Sem isso, o limite de tentativas de login
  enxerga todos os usuários com o mesmo IP.
- `STORAGE_DRIVER=s3` e as variáveis `S3_*`: necessárias quando o disco do servidor é temporário ou há
  mais de uma instância. Com `local`, o `UPLOAD_DIR` precisa estar em um volume permanente.
- `NEWFLOW_AUTOMATION_WORKER_ENABLED=true`: sem isso, timers e automações dos fluxos não rodam.

### Backup

O banco e os arquivos precisam ser copiados juntos, porque o banco guarda apenas a referência de cada arquivo.

```bash
pg_dump --format=custom --file=newflow.dump "$DATABASE_URL"
pg_restore --no-owner --dbname="$BANCO_DE_TESTE" newflow.dump
```

Copie também o bucket ou o `UPLOAD_DIR`, e teste a restauração em um banco separado antes de precisar dela.
