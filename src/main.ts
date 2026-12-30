// Precisa ser o primeiro import: limites de upload e armazenamento leem o .env ao carregar os modulos.
import 'dotenv/config'
import { ConsoleLogger, Logger, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { HttpAdapterHost, NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import helmet from 'helmet'
import { AppModule } from './app.module'
import { resolveCorsOrigins } from './auth/auth-security'
import { HttpErrorFilter } from './common/http-exception.filter'

async function bootstrap() {
  const production = process.env.NODE_ENV === 'production'
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new ConsoleLogger({ json: production, colors: !production }),
  })
  const config = app.get(ConfigService)

  // Quantidade de proxies a frente da API. Sem isso, todos os usuarios dividem o mesmo IP no limite de login.
  const proxies = Number(config.get('TRUST_PROXY_HOPS') || 0)
  if (!Number.isInteger(proxies) || proxies < 0) throw new Error('TRUST_PROXY_HOPS deve ser um numero inteiro.')
  if (proxies) app.set('trust proxy', proxies)

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
  // O XML BPMN e as configuracoes de um workflow passam facilmente do limite padrao de 100 KB.
  app.useBodyParser('json', { limit: config.get<string>('JSON_BODY_LIMIT') || '5mb' })
  app.setGlobalPrefix('api')

  app.enableCors({
    origin: resolveCorsOrigins(config.get<string>('CORS_ORIGIN'), production),
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  })

  app.useGlobalFilters(new HttpErrorFilter(app.get(HttpAdapterHost).httpAdapter))
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  )
  app.enableShutdownHooks()

  const port = Number(config.get('PORT') || 3000)
  await app.listen(port)

  new Logger('Bootstrap').log(`NewFlow API na porta ${port}, prefixo /api`)
}

bootstrap().catch((error) => {
  console.error(error)
  process.exit(1)
})
