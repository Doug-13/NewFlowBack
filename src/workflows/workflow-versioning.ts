import { randomUUID } from 'node:crypto'

/** Versao substituida: some das listagens, mas segue valendo para os documentos que nasceram nela. */
export const SUPERSEDED = 'superseded'

const GRAPH_KEYS = ['elements', 'transitions', 'activityConfigs', 'activityActions', 'activityMetadata'] as const

export function changesGraph(body: any): boolean {
  return GRAPH_KEYS.some((key) => Array.isArray(body?.[key]))
}

const ACTIVITY_TABLES = [
  'workflow_activity_configs', 'workflow_activity_actions', 'workflow_activity_metadata',
  'workflow_activity_config_users', 'workflow_activity_config_roles', 'workflow_activity_config_groups',
  'workflow_activity_config_areas', 'workflow_activity_config_disciplines', 'workflow_activity_config_positions',
] as const

/**
 * Antes de alterar o desenho de um workflow com documentos, congela o desenho atual em uma copia
 * e transfere esses documentos para ela. O id do workflow vigente nao muda.
 */
export async function preserveVersionInUse(tx: any, workflowId: string): Promise<string | null> {
  await tx.$queryRaw`SELECT id FROM workflows WHERE id = ${workflowId}::uuid FOR UPDATE`
  const documents = await tx.document_instances.count({ where: { workflow_id: workflowId } })
  if (!documents) return null

  const { id: _id, ...workflow } = await tx.workflows.findUniqueOrThrow({ where: { id: workflowId } })
  const copyId = randomUUID()
  await tx.workflows.create({ data: { ...workflow, id: copyId, public_id: randomUUID(), status: SUPERSEDED } })

  const elements = await tx.workflow_elements.findMany({ where: { workflow_id: workflowId } })
  const elementIds = new Map<string, string>(elements.map((item: any) => [item.id, randomUUID()]))
  await tx.workflow_elements.createMany({
    data: elements.map((item: any) => ({ ...item, id: elementIds.get(item.id), public_id: randomUUID(), workflow_id: copyId })),
  })
  const transitions = await tx.workflow_transitions.findMany({ where: { workflow_id: workflowId } })
  await tx.workflow_transitions.createMany({
    data: transitions.map((item: any) => ({ ...item, id: randomUUID(), public_id: randomUUID(), workflow_id: copyId })),
  })
  const elementConfigs = await tx.workflow_element_configs.findMany({ where: { workflow_id: workflowId } })
  await tx.workflow_element_configs.createMany({
    data: elementConfigs.map((item: any) => ({
      ...item, id: randomUUID(), workflow_id: copyId, workflow_element_id: elementIds.get(item.workflow_element_id),
    })),
  })
  for (const table of ACTIVITY_TABLES) {
    const rows = await tx[table].findMany({ where: { workflow_id: workflowId } })
    if (rows.length) {
      await tx[table].createMany({ data: rows.map((item: any) => ({ ...item, id: randomUUID(), workflow_id: copyId })) })
    }
  }

  await tx.document_instances.updateMany({ where: { workflow_id: workflowId }, data: { workflow_id: copyId } })
  await tx.documents.updateMany({ where: { workflow_id: workflowId }, data: { workflow_id: copyId } })
  // Jobs so executam quando o workflow do job e o do documento coincidem.
  await tx.workflow_automation_jobs.updateMany({ where: { workflow_id: workflowId }, data: { workflow_id: copyId } })
  return copyId
}
