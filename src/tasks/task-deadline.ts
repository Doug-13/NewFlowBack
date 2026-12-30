import { deadlineRules } from '../workflow-automation/workflow-schedule-policy'

type ActivityDeadline = { deadline_mode?: string | null; deadline_value?: number | null; deadline_fixed_at?: Date | null }

/** Prazo da atividade: regra BPMN do elemento, depois a configuracao da atividade, depois o prazo do documento. */
export function taskDueAt(
  element: { element_kind?: string | null; config?: unknown } | undefined,
  activity: ActivityDeadline | undefined,
  enteredAt: Date,
  documentDueDate?: Date | null,
): Date | null {
  try {
    const rules = element ? deadlineRules(element) : null
    if (rules) return new Date(enteredAt.getTime() + rules.minutes * 60_000)
  } catch {
    // Configuracao de prazo invalida nao pode esconder a tarefa do responsavel.
  }
  const value = activity?.deadline_value
  if (activity?.deadline_mode === 'fixed-date' && activity.deadline_fixed_at) return activity.deadline_fixed_at
  if (value && value > 0) {
    if (activity?.deadline_mode === 'hours') return new Date(enteredAt.getTime() + value * 3_600_000)
    if (activity?.deadline_mode === 'days') return new Date(enteredAt.getTime() + value * 86_400_000)
  }
  return documentDueDate ?? null
}
