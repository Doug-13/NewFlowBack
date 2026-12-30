import { BadRequestException, ConflictException } from '@nestjs/common'
import { requiresCompletedStep } from './required-metadata'

export type TransitionRecord = {
  id?: string
  sequence_flow_id?: string | null
  outcome?: string | null
  is_default?: boolean | null
  order_index?: number | null
  target_element_id: string
}
export type ActionRecord = {
  action_key: string
  action_label?: string | null
  outcome?: string | null
  is_active?: boolean | null
  requires_comment?: boolean | null
  next_element_id?: string | null
}

/** User-supplied outcome is never authoritative when actions are configured. */
export function authorizeWorkflowAction(
  actions: ActionRecord[],
  request: { actionId?: unknown; action?: unknown; outcome?: unknown; comment?: unknown },
): { actionKey: string; label: string | null; outcome: string | null; targetId: string | null } {
  const requested = String(request.actionId ?? request.action ?? '').trim()
  if (!requested) throw new BadRequestException('Informe a ação da atividade.')
  if (!actions.length) {
    return { actionKey: requested, label: null, outcome: typeof request.outcome === 'string' ? request.outcome : null, targetId: null }
  }
  const active = actions.filter(item => item.is_active !== false)
  // Workflows antigos do Studio gravaram o resultado como chave e enviam o id da acao: so vale se for inequivoco.
  const sameOutcome = active.filter(item => item.outcome && item.outcome === request.outcome)
  const action = active.find(item => item.action_key === requested)
    ?? (actions.some(item => item.action_key === requested) || sameOutcome.length !== 1 ? undefined : sameOutcome[0])
  if (!action) throw new BadRequestException('Ação não permitida nesta atividade.')
  if (action.requires_comment && !String(request.comment ?? '').trim()) {
    throw new BadRequestException('Esta ação exige comentário.')
  }
  return { actionKey: action.action_key, label: action.action_label ?? null, outcome: action.outcome ?? null, targetId: action.next_element_id ?? null }
}

/** Do not silently take an approval's default/rejection route. */
export function chooseWorkflowTransition(
  transitions: TransitionRecord[],
  outcome: string | null,
  targetId: string | null = null,
): TransitionRecord {
  const ordered = [...transitions].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  if (targetId) {
    const targeted = ordered.find(item => item.target_element_id === targetId && (!outcome || item.outcome === outcome))
    if (!targeted) throw new ConflictException('Destino configurado não corresponde a uma transição válida.')
    return targeted
  }
  if (outcome) {
    const matching = ordered.filter(item => item.outcome === outcome)
    if (matching.length !== 1) throw new ConflictException('Resultado sem uma transição única e válida.')
    return matching[0]
  }
  const defaults = ordered.filter(item => item.is_default === true)
  if (defaults.length === 1) return defaults[0]
  if (defaults.length > 1) throw new ConflictException('Workflow possui mais de uma transição padrão.')
  if (ordered.length === 1) return ordered[0]
  throw new ConflictException('Não existe uma transição inequívoca para esta atividade.')
}

type StepAction = { actionKey: string; label: string | null; outcome: string | null; targetId: string | null }

/**
 * Saida da atividade. O Studio nao grava resultado nas setas: com uma unica saida sem resultado,
 * a acao segue por ela. Reprovar ou devolver so avanca assim quando um gateway decide o destino.
 */
export function chooseStepTransition(transitions: TransitionRecord[], action: StepAction, leadsToGateway: boolean): TransitionRecord {
  if (!action.targetId && action.outcome && transitions.length && transitions.every(item => !item.outcome)) {
    if (transitions.length === 1 && (leadsToGateway || requiresCompletedStep(action.actionKey, action.outcome))) return transitions[0]
    throw new ConflictException(`O workflow não define para onde vai a ação "${action.label ?? action.outcome}". Configure o gateway no Studio.`)
  }
  return chooseWorkflowTransition(transitions, action.outcome, action.targetId)
}

/** Roteamento por acao configurado no gateway do Studio (config.actionRoutes). */
export function routeByGatewayAction<T extends TransitionRecord>(gatewayConfig: unknown, transitions: T[], action: StepAction): T | null {
  const routes = (gatewayConfig as { actionRoutes?: unknown } | null)?.actionRoutes
  if (!Array.isArray(routes)) return null
  const route = routes.find(item => item?.actionId === action.actionKey)
    ?? routes.find(item => action.label && item?.actionLabel === action.label)
  return transitions.find(item => route?.sequenceFlowId && item.sequence_flow_id === route.sequenceFlowId) ?? null
}
