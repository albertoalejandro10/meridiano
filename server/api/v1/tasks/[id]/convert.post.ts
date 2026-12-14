import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'

// Promote a monthly task to a long task: what looked like a one-month errand
// turned out to be a project. The row moves between two tables, so the id
// changes — the client refreshes both lists rather than patching one in place.
//
// A due day survives only as the month it fell in — long tasks carry a loose
// horizon, never a deadline — and `month`/`carriedFromMonth` are dropped along
// with the month scoping they encoded. A task with no due day gets no horizon:
// the month it happened to sit in was never a commitment. A link to a
// *different* long task is dropped too: a long task can't be a next action
// toward another one.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!

  const task = await db.query.tasks.findFirst({
    where: (t, { and, eq }) => and(eq(t.id, id), eq(t.userId, userId)),
  })
  if (!task) throw createError({ statusCode: 404, statusMessage: 'Task not found' })

  return await db.transaction(async (tx) => {
    const [longTask] = await tx
      .insert(schema.longTasks)
      .values({
        userId,
        projectId: task.projectId,
        categoryId: task.categoryId,
        title: task.title,
        notes: task.notes,
        priority: task.priority,
        targetMonth: task.dueDate?.slice(0, 7) ?? null,
        done: task.done,
        completedAt: task.completedAt,
      })
      .returning()

    await tx.delete(schema.tasks).where(and(eq(schema.tasks.id, id), eq(schema.tasks.userId, userId)))

    return longTask
  })
})
