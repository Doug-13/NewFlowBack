import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

/** Publico e sem dados: usado pela hospedagem para saber se a instancia pode receber trafego. */
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch {
      throw new ServiceUnavailableException('Banco de dados indisponível.')
    }
    return { status: 'ok' }
  }
}
