import { db, schema } from '@nuxthub/db'
import { taskSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const body = await readValidatedBody(event, taskSchema.parse)

  if (body.longTaskId) await assertLongTaskOwnership(userId, body.longTaskId)

  // Also the ownership check for categoryId/projectId — the FKs only require the
  // rows to exist, so cross-tenant ids would otherwise pass Zod and land.
  const projectId = await resolveTaskProject(userId, body.categoryId ?? null, body.projectId)

  const [task] = await db
    .insert(schema.tasks)
    .values({
      ...body,
      userId,
      projectId,
      dueDate: body.dueDate ? toDateStr(body.dueDate) : null,
      completedAt: body.done ? new Date() : null,
    })
    .returning()
  return task
})
