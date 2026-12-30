import { UnprocessableEntityException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

/** Reprovar, devolver ou cancelar nao exige o preenchimento da etapa. */
export function requiresCompletedStep(actionKey: string, outcome: string | null): boolean {
  return !/reject|reprov|change|return|devol|cancel/i.test(outcome ?? actionKey)
}

export function isEmptyMetadataValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value as object).length === 0
  return false
}

export async function assertRequiredMetadata(
  prisma: PrismaService,
  document: { id: string; workflow_id: string },
  elementId: string | null | undefined,
): Promise<void> {
  if (!elementId) return
  const fields = await prisma.workflow_activity_metadata.findMany({
    where: { workflow_id: document.workflow_id, element_id: elementId },
    select: { metadata_definition_id: true, is_required: true, is_read_only: true },
  })
  // Campo somente leitura nao pode ser preenchido nesta etapa, portanto nao a bloqueia.
  const editable = fields.filter((field) => !field.is_read_only)
  if (!editable.length) return
  const ids = editable.map((field) => field.metadata_definition_id)
  const [definitions, values] = await Promise.all([
    prisma.metadata_definitions.findMany({ where: { id: { in: ids } }, select: { id: true, label: true, is_required: true, is_active: true } }),
    prisma.metadata_values.findMany({
      where: { document_instance_id: document.id, metadata_definition_id: { in: ids } },
      select: { metadata_definition_id: true, value: true },
    }),
  ])
  const definitionById = new Map(definitions.map((item) => [item.id, item]))
  const valueById = new Map(values.map((item) => [item.metadata_definition_id, item.value]))
  const missing = editable
    .filter((field) => {
      const definition = definitionById.get(field.metadata_definition_id)
      return definition?.is_active && (field.is_required || definition.is_required)
        && isEmptyMetadataValue(valueById.get(field.metadata_definition_id))
    })
    .map((field) => ({ metadataDefinitionId: field.metadata_definition_id, label: definitionById.get(field.metadata_definition_id)!.label }))
  if (missing.length) {
    throw new UnprocessableEntityException({
      statusCode: 422,
      error: 'Unprocessable Entity',
      message: `Preencha os campos obrigatórios da etapa: ${missing.map((item) => item.label).join(', ')}.`,
      fields: missing,
    })
  }
}
