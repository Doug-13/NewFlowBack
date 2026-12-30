import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { Prisma } from '../generated/prisma/client'

const DATABASE_ERRORS: Record<string, [HttpStatus, string]> = {
  P2000: [HttpStatus.BAD_REQUEST, 'Valor maior que o permitido para o campo.'],
  P2002: [HttpStatus.CONFLICT, 'Já existe um registro com esses dados.'],
  P2003: [HttpStatus.CONFLICT, 'O registro está vinculado a outros dados.'],
  P2007: [HttpStatus.BAD_REQUEST, 'Identificador ou valor inválido.'],
  P2023: [HttpStatus.BAD_REQUEST, 'Identificador ou valor inválido.'],
  P2025: [HttpStatus.NOT_FOUND, 'Registro não encontrado.'],
}

/** Traduz erros conhecidos do banco; os demais viram 500 sem detalhes internos na resposta. */
@Catch()
export class HttpErrorFilter extends BaseExceptionFilter {
  private readonly errors = new Logger('HttpError')

  catch(exception: unknown, host: ArgumentsHost) {
    if (exception instanceof Prisma.PrismaClientKnownRequestError && DATABASE_ERRORS[exception.code]) {
      const [status, message] = DATABASE_ERRORS[exception.code]
      this.errors.warn(`${exception.code} em ${host.switchToHttp().getRequest().method} ${host.switchToHttp().getRequest().path}`)
      return super.catch(new HttpException({ statusCode: status, message }, status), host)
    }
    super.catch(exception, host)
  }
}
