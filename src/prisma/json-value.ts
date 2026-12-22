import { Prisma } from '../generated/prisma/client'

/** Campo limpo no formulario chega como null/undefined; a coluna JSON obrigatoria guarda o null do JSON. */
export function toJsonValue(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue)
}
