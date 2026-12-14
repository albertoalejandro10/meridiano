import { db, schema } from '@nuxthub/db'
import { longTaskSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const body = await readValidatedBody(event, longTaskSchema.parse)

  // Also the ownership check for categoryId/projectId (the FKs don't scope by user).
  const projectId = await resolveTaskProject(userId, body.categoryId ?? null, body.projectId)

  const [longTask] = await db
    .insert(schema.longTasks)
    .values({
      ...body,
      userId,
      projectId,
      // Already a 'yyyy-MM' string — no date conversion, and no month bound.
      targetMonth: body.targetMonth ?? null,
      completedAt: body.done ? new Date() : null,
    })
    .returning()
  return longTask
})
