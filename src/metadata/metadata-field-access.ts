import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import type { PrismaService } from '../prisma/prisma.service'
import { actionableElementIds, CLOSED_DOCUMENT_STATUSES } from '../workflow-runtime/assignment-access'
import { findBlockedFields } from './metadata-write-policy'

type SubmittedField = { metadataDefinitionId: string; value?: unknown }
type DocumentRecord = {
  id: string
  account_id: string
  status: string
  workflow_id: string
  current_element_id: string | null
  current_assigned_user_id: string | null
  created_by_id: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isAdmin = (user: any) => String(user?.role ?? '').toLowerCase() === 'admin'

/** Um documento so guarda valores de metadados da propria conta ou globais. */
export async function assertAccountDefinitions(prisma: PrismaService, accountId: string, definitionIds: string[]): Promise<void> {
  const ids = [...new Set(definitionIds)]
  if (!ids.length) return
  const known = ids.every((id) => UUID.test(id))
    ? await prisma.metadata_definitions.count({ where: { id: { in: ids }, OR: [{ account_id: accountId }, { account_id: null }] } })
    : 0
  if (known !== ids.length) throw new BadRequestException('Metadado inexistente nesta conta.')
}

/**
 * Quem responde pela etapa altera os campos dela; o autor, apenas no rascunho ou quando a etapa e dele.
 * Somente leitura vale para todos, exceto o administrador. Valores repetidos sem mudanca sao aceitos.
 */
export async function assertWritableFields(prisma: PrismaService, document: DocumentRecord, submitted: SubmittedField[], user: any): Promise<void> {
  if (CLOSED_DOCUMENT_STATUSES.includes(document.status)) {
    throw new ConflictException('Esta revisão está encerrada. Crie uma nova revisão para alterar os campos.')
  }
  await assertAccountDefinitions(prisma, document.account_id, submitted.map((item) => item.metadataDefinitionId))
  if (!submitted.length || isAdmin(user)) return
  const isAuthor = document.created_by_id === user.id
  const actionable = await actionableElementIds(prisma, user, document)
  const stepIds = actionable.length ? actionable : isAuthor && document.status === 'draft' ? [document.current_element_id ?? ''] : []
  const [stepFields, storedValues] = await Promise.all([
    prisma.workflow_activity_metadata.findMany({
      where: { workflow_id: document.workflow_id, element_id: { in: stepIds } },
      select: { metadata_definition_id: true, is_read_only: true },
    }),
    prisma.metadata_values.findMany({
      where: { document_instance_id: document.id },
      select: { metadata_definition_id: true, value: true },
    }),
  ])
  const blocked = findBlockedFields({ submitted, stepFields, storedValues, isAuthor: isAuthor && stepIds.length > 0 })
  if (blocked.length) throw new ForbiddenException('Há campos que não podem ser alterados nesta etapa.')
}

/**
 * Campos que o usuario pode ler agora: os configurados na etapa. Com ramos paralelos, os da etapa dele
 * ou, para quem so acompanha, os das etapas ativas. Retorna null quando nao ha restricao: administrador
 * ou etapa sem campos configurados, a mesma regra que a tela do documento usa.
 */
export async function visibleFieldIds(prisma: PrismaService, document: DocumentRecord, user: any): Promise<Set<string> | null> {
  if (isAdmin(user)) return null
  let stepIds = await actionableElementIds(prisma, user, document)
  if (!stepIds.length) {
    const tokens = await prisma.workflow_execution_tokens.findMany({
      where: { account_id: document.account_id, document_instance_id: document.id, status: 'active' },
      select: { element_id: true },
    })
    stepIds = tokens.length ? tokens.map((token) => token.element_id) : [document.current_element_id ?? '']
  }
  const fields = await prisma.workflow_activity_metadata.findMany({
    where: { workflow_id: document.workflow_id, element_id: { in: stepIds } },
    select: { metadata_definition_id: true },
  })
  return fields.length ? new Set(fields.map((field) => field.metadata_definition_id)) : null
}
