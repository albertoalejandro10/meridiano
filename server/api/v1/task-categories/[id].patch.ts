import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { taskCategoryUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, taskCategoryUpdateSchema.parse)

  assertNotEmpty(body)

  // The FK only requires the project row to exist — reject one the user doesn't own.
  if (body.projectId) await assertTaskProjectOwnership(userId, body.projectId)

  try {
    const [updated] = await db
      .update(schema.taskCategories)
      .set(body)
      .where(and(eq(schema.taskCategories.id, id), eq(schema.taskCategories.userId, userId)))
      .returning()
    if (!updated) throw createError({ statusCode: 404, statusMessage: 'Task category not found' })

    // Reassigning a topic to another project moves its tasks and long tasks with
    // it: their projectId mirrors the category's, so leaving them behind would
    // desync the two — and drop them into a tab their category no longer lives in.
    if (body.projectId !== undefined) {
      await Promise.all([
        db.update(schema.tasks)
          .set({ projectId: updated.projectId })
          .where(and(eq(schema.tasks.categoryId, id), eq(schema.tasks.userId, userId))),
        db.update(schema.longTasks)
          .set({ projectId: updated.projectId })
          .where(and(eq(schema.longTasks.categoryId, id), eq(schema.longTasks.userId, userId))),
      ])
    }

    return updated
  }
  catch (err) {
    if (isUniqueViolation(err)) {
      throw createError({ statusCode: 409, statusMessage: 'Category name already in use' })
    }
    throw err
  }
})
