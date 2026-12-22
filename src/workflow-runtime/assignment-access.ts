import { ForbiddenException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { assertActivityAssignee, type AssignmentIdentity } from './assignment-policy'

export const CLOSED_DOCUMENT_STATUSES = ['completed', 'published', 'archived', 'cancelled']

/** Grupos, funcoes e areas do usuario, sempre lidos do banco e limitados a conta. */
export async function resolveAssignmentIdentity(
  prisma: PrismaService,
  user: { id: string; accountId: string },
): Promise<Required<AssignmentIdentity>> {
  const [identity, groupRecords, roleRecords, areaRecords] = await Promise.all([
    prisma.users.findFirst({where: {id: user.id, account_id: user.accountId, is_active: true}, select: {id: true, role: true, department: true, job_title: true, position: true}}),
    prisma.organization_groups.findMany({where: {account_id: user.accountId, is_active: true}, select: {id: true, member_ids: true}}),
    prisma.organization_roles.findMany({where: {account_id: user.accountId, is_active: true}, select: {id: true, name: true, code: true}}),
    prisma.organization_areas.findMany({where: {account_id: user.accountId, type: 'area', is_active: true}, select: {id: true, name: true, code: true}}),
  ])
  const names = [identity?.role, identity?.job_title, identity?.position].filter(Boolean).map(v => String(v).trim().toLowerCase())
  const departments = [identity?.department].filter(Boolean).map(v => String(v).trim().toLowerCase())
  return {
    id: identity?.id ?? '',
    groupIds: groupRecords.filter(group => Array.isArray(group.member_ids) && (group.member_ids as string[]).includes(user.id)).map(group => group.id),
    roleIds: roleRecords.filter(role => names.includes(role.name.trim().toLowerCase()) || Boolean(role.code && names.includes(role.code.trim().toLowerCase()))).map(role => role.id),
    areaIds: areaRecords.filter(area => departments.includes(area.name.trim().toLowerCase()) || Boolean(area.code && departments.includes(area.code.trim().toLowerCase()))).map(area => area.id),
  }
}

function isStartElement(prisma: PrismaService, where: { workflow_id: string; element_id: string }): Promise<boolean> {
  return prisma.workflow_elements.findFirst({ where: { ...where, is_start: true }, select: { id: true } }).then(Boolean)
}

/** Look up assignees from server-side workflow configuration, scoped to the authenticated account. */
export async function enforceWorkflowAssignee(
  prisma: PrismaService,
  user: { id: string; accountId: string },
  document: { workflow_id: string; current_element_id?: string | null; current_assigned_user_id?: string | null; created_by_id?: string | null },
): Promise<void> {
  // A nominal assignment takes priority and requires no additional lookup.
  if (document.current_assigned_user_id) {
    assertActivityAssignee({userIds: [], groupIds: [], roleIds: [], areaIds: []}, user, document.current_assigned_user_id)
    return
  }
  const where = { workflow_id: document.workflow_id, element_id: document.current_element_id ?? '' }
  const [users, groups, roles, areas, identity] = await Promise.all([
    prisma.workflow_activity_config_users.findMany({where, select: {user_id: true}}),
    prisma.workflow_activity_config_groups.findMany({where, select: {group_id: true}}),
    prisma.workflow_activity_config_roles.findMany({where, select: {role_id: true}}),
    prisma.workflow_activity_config_areas.findMany({where, select: {area_id: true}}),
    resolveAssignmentIdentity(prisma, user),
  ])
  // O evento de inicio do Studio nao tem responsavel: quem criou o documento e quem o envia.
  if (![users, groups, roles, areas].some(list => list.length) && document.created_by_id === user.id
    && await isStartElement(prisma, where)) return
  assertActivityAssignee({
    userIds: users.map(item => item.user_id),
    groupIds: groups.map(item => item.group_id),
    roleIds: roles.map(item => item.role_id),
    areaIds: areas.map(item => item.area_id),
  }, identity)
}

/** Nomes de quem responde pela atividade atual, para exibicao. */
export async function currentResponsibleNames(
  prisma: PrismaService,
  document: { account_id: string; status: string; workflow_id: string; current_element_id?: string | null; current_assigned_user_id?: string | null; created_by_name?: string | null },
): Promise<string[]> {
  if (CLOSED_DOCUMENT_STATUSES.includes(document.status)) return []
  const account = { account_id: document.account_id }
  const select = { name: true }
  if (document.current_assigned_user_id) {
    return (await prisma.users.findMany({ where: { ...account, id: document.current_assigned_user_id }, select })).map(item => item.name)
  }
  const where = { workflow_id: document.workflow_id, element_id: document.current_element_id ?? '' }
  const [users, groups, roles, areas] = await Promise.all([
    prisma.workflow_activity_config_users.findMany({ where, select: { user_id: true } }),
    prisma.workflow_activity_config_groups.findMany({ where, select: { group_id: true } }),
    prisma.workflow_activity_config_roles.findMany({ where, select: { role_id: true } }),
    prisma.workflow_activity_config_areas.findMany({ where, select: { area_id: true } }),
  ])
  const names = await Promise.all([
    prisma.users.findMany({ where: { ...account, id: { in: users.map(item => item.user_id) } }, select }),
    prisma.organization_groups.findMany({ where: { ...account, id: { in: groups.map(item => item.group_id) } }, select }),
    prisma.organization_roles.findMany({ where: { ...account, id: { in: roles.map(item => item.role_id) } }, select }),
    prisma.organization_areas.findMany({ where: { ...account, id: { in: areas.map(item => item.area_id) } }, select }),
  ])
  if (![users, groups, roles, areas].some(list => list.length) && await isStartElement(prisma, where)) {
    return document.created_by_name ? [document.created_by_name] : []
  }
  return names.flat().map(item => item.name)
}

/**
 * Etapas do documento em que o usuario pode atuar agora. Com ramos paralelos ativos, valem os tokens;
 * caso contrario, a atividade atual. Usa a mesma regra que autoriza a execucao da acao.
 */
export async function actionableElementIds(
  prisma: PrismaService,
  user: { id: string; accountId: string },
  document: { id: string; status?: string; workflow_id: string; current_element_id?: string | null; current_assigned_user_id?: string | null; created_by_id?: string | null },
): Promise<string[]> {
  if (CLOSED_DOCUMENT_STATUSES.includes(document.status ?? '')) return []
  const tokens = await prisma.workflow_execution_tokens.findMany({
    where: { account_id: user.accountId, document_instance_id: document.id, status: { in: ['active', 'arrived'] } },
    select: { element_id: true, status: true },
  })
  const candidates = tokens.length
    ? tokens.filter(token => token.status === 'active').map(token => ({ elementId: token.element_id, assigned: null }))
    : document.current_element_id
      ? [{ elementId: document.current_element_id, assigned: document.current_assigned_user_id ?? null }]
      : []
  const allowed: string[] = []
  for (const candidate of candidates) {
    try {
      await enforceWorkflowAssignee(prisma, user, {
        workflow_id: document.workflow_id, current_element_id: candidate.elementId, current_assigned_user_id: candidate.assigned, created_by_id: document.created_by_id,
      })
      allowed.push(candidate.elementId)
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error
    }
  }
  return allowed
}
