import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ResourceAccessService } from '../security/resource-access.service'
import { CLOSED_DOCUMENT_STATUSES, resolveAssignmentIdentity } from '../workflow-runtime/assignment-access'
import { taskDueAt } from './task-deadline'

export type MyTask = {
  id: string; documentInstanceId: string; documentTitle: string; documentName: string; documentCode: string
  processId: string; processName: string | null; workflowStepId: string; elementId: string; stepName: string
  assignedToUserId: string; assignedToUserName: string; status: 'pending'; dueAt: string | null; createdAt: string
}

/** A caixa de tarefas e calculada pela mesma regra de responsavel que autoriza a acao no motor. */
@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService, private readonly access: ResourceAccessService) {}

  async my(user: any, filter: { processId?: string } = {}): Promise<MyTask[]> {
    const allowed = await this.access.availableProcessIds(user)
    const processIds = filter.processId ? allowed.filter((id) => id === filter.processId) : allowed
    if (!processIds.length) return []

    const assigned = await this.assignedSteps(user)
    const open = { account_id: user.accountId, process_id: { in: processIds }, status: { notIn: CLOSED_DOCUMENT_STATUSES } }
    const workflowIds = [...new Set(assigned.map((step) => step.workflow_id))]
    const stepKeys = new Set(assigned.map((step) => `${step.workflow_id}:${step.element_id}`))

    const documents = await this.prisma.document_instances.findMany({
      where: { ...open, OR: [{ current_assigned_user_id: user.id }, { workflow_id: { in: workflowIds } }, { created_by_id: user.id }] },
    })
    if (!documents.length) return []
    const documentIds = documents.map((document) => document.id)
    const tokens = await this.prisma.workflow_execution_tokens.findMany({
      where: { account_id: user.accountId, document_instance_id: { in: documentIds }, status: { in: ['active', 'arrived'] } },
    })
    const tokensByDocument = new Map<string, typeof tokens>()
    for (const token of tokens) {
      tokensByDocument.set(token.document_instance_id, [...(tokensByDocument.get(token.document_instance_id) ?? []), token])
    }

    // Inicio sem responsavel configurado: o proprio autor envia o documento.
    const ownStarts = await this.unassignedStarts(documents.filter((document) => document.created_by_id === user.id).map((document) => document.workflow_id))

    const pending = documents.flatMap((document) => {
      const branches = tokensByDocument.get(document.id)
      if (branches) {
        return branches
          .filter((token) => token.status === 'active' && stepKeys.has(`${document.workflow_id}:${token.element_id}`))
          .map((token) => ({ document, elementId: token.element_id, taskId: token.id, enteredAt: token.updated_at as Date | null }))
      }
      const elementId = document.current_element_id
      if (!elementId) return []
      const mine = document.current_assigned_user_id
        ? document.current_assigned_user_id === user.id
        : stepKeys.has(`${document.workflow_id}:${elementId}`)
          || (document.created_by_id === user.id && ownStarts.has(`${document.workflow_id}:${elementId}`))
      return mine ? [{ document, elementId, taskId: `${document.id}:${elementId}`, enteredAt: null as Date | null }] : []
    })
    if (!pending.length) return []

    const usedWorkflows = [...new Set(pending.map((item) => item.document.workflow_id))]
    const [elements, configs, lastActions] = await Promise.all([
      this.prisma.workflow_elements.findMany({ where: { workflow_id: { in: usedWorkflows }, account_id: user.accountId } }),
      this.prisma.workflow_activity_configs.findMany({ where: { workflow_id: { in: usedWorkflows } } }),
      this.prisma.document_action_history.groupBy({
        by: ['document_instance_id'],
        where: { document_instance_id: { in: pending.map((item) => item.document.id) } },
        _max: { executed_at: true },
      }),
    ])
    const key = (workflowId: string, elementId: string) => `${workflowId}:${elementId}`
    const elementByKey = new Map(elements.map((item) => [key(item.workflow_id, item.element_id), item]))
    const configByKey = new Map(configs.map((item) => [key(item.workflow_id, item.element_id), item]))
    const lastActionByDocument = new Map(lastActions.map((item) => [item.document_instance_id, item._max.executed_at]))

    return pending
      .map(({ document, elementId, taskId, enteredAt }) => {
        const element = elementByKey.get(key(document.workflow_id, elementId))
        const entered = enteredAt ?? lastActionByDocument.get(document.id) ?? document.created_at
        const due = taskDueAt(element, configByKey.get(key(document.workflow_id, elementId)), entered, document.due_date)
        return {
          id: taskId,
          documentInstanceId: document.id,
          documentTitle: document.title,
          documentName: document.title,
          documentCode: document.code,
          processId: document.process_id,
          processName: document.process_name,
          workflowStepId: elementId,
          elementId,
          stepName: element?.name ?? document.current_step_name ?? 'Atividade',
          assignedToUserId: user.id,
          assignedToUserName: user.name,
          status: 'pending' as const,
          dueAt: due ? due.toISOString() : null,
          createdAt: entered.toISOString(),
        }
      })
      .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || a.createdAt.localeCompare(b.createdAt))
  }

  private async unassignedStarts(workflowIds: string[]): Promise<Set<string>> {
    const workflows = { workflow_id: { in: [...new Set(workflowIds)] } }
    const select = { workflow_id: true, element_id: true }
    const [starts, ...configured] = await Promise.all([
      this.prisma.workflow_elements.findMany({ where: { ...workflows, is_start: true }, select }),
      this.prisma.workflow_activity_config_users.findMany({ where: workflows, select }),
      this.prisma.workflow_activity_config_groups.findMany({ where: workflows, select }),
      this.prisma.workflow_activity_config_roles.findMany({ where: workflows, select }),
      this.prisma.workflow_activity_config_areas.findMany({ where: workflows, select }),
    ])
    const taken = new Set(configured.flat().map((step) => `${step.workflow_id}:${step.element_id}`))
    return new Set(starts.map((step) => `${step.workflow_id}:${step.element_id}`).filter((key) => !taken.has(key)))
  }

  private async assignedSteps(user: any): Promise<{ workflow_id: string; element_id: string }[]> {
    const identity = await resolveAssignmentIdentity(this.prisma, user)
    const select = { workflow_id: true, element_id: true }
    const lists = await Promise.all([
      this.prisma.workflow_activity_config_users.findMany({ where: { user_id: user.id }, select }),
      this.prisma.workflow_activity_config_groups.findMany({ where: { group_id: { in: identity.groupIds } }, select }),
      this.prisma.workflow_activity_config_roles.findMany({ where: { role_id: { in: identity.roleIds } }, select }),
      this.prisma.workflow_activity_config_areas.findMany({ where: { area_id: { in: identity.areaIds } }, select }),
    ])
    return lists.flat()
  }
}
