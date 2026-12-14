import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { longTaskConvertSchema } from '~~/shared/schemas'

// Demote a long task to a monthly one: the "project" turned out to be a single
// month's work. The row moves between two tables, so the id changes.
//
// It lands in the month the client is looking at rather than the month implied
// by its horizon — the same predictability rule as moveToMonth/carry-over, where
// a task always ends up where you're working. It arrives with no due day: a
// month-wide horizon can't name one, and inventing a day the user never picked
// would be worse than leaving the task due whenever the month ends.
//
// Monthly tasks that pointed at this one as their next action stay put and are
// unlinked by the FK (`long_task_id` set null) — that work is real history.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const { month } = await readValidatedBody(event, longTaskConvertSchema.parse)

  const longTask = await db.query.longTasks.findFirst({
    where: (lt, { and, eq }) => and(eq(lt.id, id), eq(lt.userId, userId)),
  })
  if (!longTask) throw createError({ statusCode: 404, statusMessage: 'Long task not found' })

  return await db.transaction(async (tx) => {
    const [task] = await tx
      .insert(schema.tasks)
      .values({
        userId,
        projectId: longTask.projectId,
        categoryId: longTask.categoryId,
        title: longTask.title,
        notes: longTask.notes,
        priority: longTask.priority,
        month,
        dueDate: null,
        done: longTask.done,
        completedAt: longTask.completedAt,
      })
      .returning()

    await tx.delete(schema.longTasks).where(and(eq(schema.longTasks.id, id), eq(schema.longTasks.userId, userId)))

    return task
  })
})
