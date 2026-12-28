import { prisma } from '../../../infra/database/prisma'
import {
  CreatePlanningData,
  CreatePlanningItemData,
  IPlanningsRepository,
  PlanningItemRecord,
  PlanningRecord,
  UpdatePlanningData,
  UpdatePlanningItemData,
} from './IPlanningsRepository'

const includeItems = {
  items: {
    orderBy: { createdAt: 'asc' as const },
  },
}

export class PrismaPlanningsRepository implements IPlanningsRepository {
  async create(data: CreatePlanningData): Promise<PlanningRecord> {
    const { items, userId, ...planning } = data

    return prisma.planning.create({
      data: {
        ...planning,
        user: { connect: { id: userId } },
        ...(items?.length
          ? {
              items: {
                create: items.map((item) => ({
                  name: item.name,
                  amount: item.amount,
                  quantity: item.quantity ?? null,
                  completed: item.completed ?? false,
                  priority: item.priority ?? 'medium',
                  category: item.category ?? null,
                  link: item.link ?? null,
                  imageUrl: item.imageUrl ?? null,
                })),
              },
            }
          : {}),
      },
      include: includeItems,
    })
  }

  async findManyByUser(userId: string): Promise<PlanningRecord[]> {
    return prisma.planning.findMany({
      where: { userId },
      include: includeItems,
      orderBy: { deadline: 'asc' },
    })
  }

  async findById(id: string, userId: string): Promise<PlanningRecord | null> {
    return prisma.planning.findFirst({
      where: { id, userId },
      include: includeItems,
    })
  }

  async findByIdWithItems(id: string, userId: string): Promise<PlanningRecord | null> {
    return this.findById(id, userId)
  }

  async update(id: string, data: UpdatePlanningData): Promise<PlanningRecord> {
    return prisma.planning.update({
      where: { id },
      data,
      include: includeItems,
    })
  }

  async delete(id: string, userId: string): Promise<void> {
    await prisma.planning.deleteMany({ where: { id, userId } })
  }

  async findItem(
    planningId: string,
    itemId: string,
    userId: string,
  ): Promise<PlanningItemRecord | null> {
    return prisma.planningItem.findFirst({
      where: {
        id: itemId,
        planningId,
        planning: { userId },
      },
    })
  }

  async updateItem(
    planningId: string,
    itemId: string,
    data: UpdatePlanningItemData,
  ): Promise<PlanningItemRecord> {
    const payload = Object.fromEntries(
      Object.entries(data).filter(([, value]) => value !== undefined),
    ) as UpdatePlanningItemData

    return prisma.planningItem.update({
      where: { id: itemId },
      data: payload,
    })
  }

  async createItem(planningId: string, _userId: string, data: CreatePlanningItemData): Promise<PlanningItemRecord> {
    return prisma.planningItem.create({
      data: {
        planningId,
        name: data.name,
        amount: data.amount,
        quantity: data.quantity ?? null,
        completed: data.completed ?? false,
        priority: data.priority ?? 'medium',
        category: data.category ?? null,
        link: data.link ?? null,
        imageUrl: data.imageUrl ?? null,
      },
    })
  }
}
