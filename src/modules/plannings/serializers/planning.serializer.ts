import { fromCents } from '../../../shared/utils/money'
import { PlanningItemRecord, PlanningRecord } from '../repositories/IPlanningsRepository'

export function sumPlanningItemsCents(items: PlanningItemRecord[]) {
  return items.reduce((sum, item) => sum + item.amount * (item.quantity ?? 1), 0)
}

export function effectiveTargetAmountCents(planning: PlanningRecord) {
  if (planning.targetAmount != null) return planning.targetAmount
  return sumPlanningItemsCents(planning.items)
}

export function serializePlanningItem(item: PlanningItemRecord) {
  return {
    id: item.id,
    name: item.name,
    amount: fromCents(item.amount),
    ...(item.quantity != null ? { quantity: item.quantity } : {}),
    completed: item.completed,
    priority: item.priority,
    ...(item.category ? { category: item.category } : {}),
    ...(item.link ? { link: item.link } : {}),
    ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
  }
}

export function serializePlanning(planning: PlanningRecord) {
  return {
    id: planning.id,
    name: planning.name,
    ...(planning.description ? { description: planning.description } : {}),
    targetAmount: fromCents(effectiveTargetAmountCents(planning)),
    deadline: planning.deadline.toISOString().slice(0, 10),
    icon: planning.icon,
    items: planning.items.map(serializePlanningItem),
  }
}
