import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ResourceAccessService } from '../security/resource-access.service'
import { TasksService } from '../tasks/tasks.service'
import { startOfDay } from './start-of-day'

const URGENT_WINDOW_MS = 48 * 60 * 60 * 1000

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ResourceAccessService,
    private readonly tasks: TasksService,
  ) {}

  private toDto(item: any) {
    return {
      id: item.id,
      accountId: item.account_id,
      processId: item.process_id,
      processName: item.process_name,
      title: item.title,
      code: item.code,
      revision: item.revision,
      status: item.status,
      workflowId: item.workflow_id,
      workflowName: item.workflow_name,
      currentStepName: item.current_step_name,
      currentStepOrderIndex: item.current_step_order_index,
      createdById: item.created_by_id,
      createdByName: item.created_by_name,
      createdAt: item.created_at,
      updatedAt: item.updated_at,
    }
  }

  /** A conta vem sempre da sessao; usuario comum enxerga apenas os processos liberados para ele. */
  async summary(user: any, processId?: string) {
    const where: any = {
      account_id: user.accountId,
      ...(processId ? { process_id: processId } : {}),
    }
    if (String(user.role ?? '').toLowerCase() !== 'admin') {
      const allowed = await this.access.availableProcessIds(user)
      where.process_id = { in: processId ? allowed.filter((id) => id === processId) : allowed }
    }

    const today = startOfDay(new Date(), process.env.APP_TIMEZONE || 'America/Sao_Paulo')
    const processFilter: string[] | null = where.process_id ? [where.process_id.in ?? where.process_id].flat() : null
    const outcomeToday = async (outcomes: string[]) => {
      const [row] = await this.prisma.$queryRaw<{ total: number }[]>`
        SELECT COUNT(DISTINCT h.document_instance_id)::int AS total
        FROM document_action_history h
        JOIN document_instances d ON d.id = h.document_instance_id
        WHERE d.account_id = ${user.accountId}
          AND (${processFilter}::text[] IS NULL OR d.process_id = ANY(${processFilter}::text[]))
          AND h.outcome = ANY(${outcomes}) AND h.executed_at >= ${today}`
      return row.total
    }

    const [myTasks, approvedToday, rejectedToday, total, inProgress, completed, published, cancelled, archived, recent] =
      await Promise.all([
        this.tasks.my(user, { processId }),
        outcomeToday(['approve', 'approved']),
        outcomeToday(['reject', 'rejected']),
        this.prisma.document_instances.count({ where }),
        this.prisma.document_instances.count({ where: { ...where, status: 'in_progress' } }),
        this.prisma.document_instances.count({ where: { ...where, status: 'completed' } }),
        this.prisma.document_instances.count({ where: { ...where, status: 'published' } }),
        this.prisma.document_instances.count({ where: { ...where, status: 'cancelled' } }),
        this.prisma.document_instances.count({ where: { ...where, status: 'archived' } }),
        this.prisma.document_instances.findMany({
          where,
          orderBy: { updated_at: 'desc' },
          take: 10,
        }),
      ])

    return {
      total,
      totalDocuments: total,
      inProgress,
      completed,
      published,
      cancelled,
      archived,
      approvedToday,
      rejectedToday,
      pendingTasks: myTasks.length,
      myUrgentTasks: myTasks
        .filter((task) => task.dueAt && new Date(task.dueAt).getTime() - Date.now() <= URGENT_WINDOW_MS)
        .slice(0, 5),
      recentDocuments: recent.map((item) => this.toDto(item)),
    }
  }
}
