import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { taskProjectDeleteSchema } from '~~/shared/schemas'

// Deleting a project never destroys work. Every category, task and long task
// belongs to exactly one project (`project_id` is NOT NULL), so there is nowhere
// for orphans to land — the client names a `moveTo` project and its contents are
// reassigned first, in the same transaction as the delete. Only an already-empty
// project may be deleted without one; the `restrict` FKs are the backstop if a
// table is ever missed here.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const { moveTo } = await getValidatedQuery(event, taskProjectDeleteSchema.parse)

  await assertTaskProjectOwnership(userId, id)
  if (moveTo === id) {
    throw createError({ statusCode: 422, statusMessage: 'Choose a different project to move the contents into' })
  }
  if (moveTo) await assertTaskProjectOwnership(userId, moveTo)

  // One filter per table: everything of this user's filed under this project.
  const inProject = {
    categories: and(eq(schema.taskCategories.projectId, id), eq(schema.taskCategories.userId, userId)),
    tasks: and(eq(schema.tasks.projectId, id), eq(schema.tasks.userId, userId)),
    longTasks: and(eq(schema.longTasks.projectId, id), eq(schema.longTasks.userId, userId)),
  }

  const [categories, tasks, longTasks] = await Promise.all([
    db.$count(schema.taskCategories, inProject.categories),
    db.$count(schema.tasks, inProject.tasks),
    db.$count(schema.longTasks, inProject.longTasks),
  ])

  if (!moveTo && categories + tasks + longTasks > 0) {
    throw createError({ statusCode: 409, statusMessage: 'Move the project contents before deleting it' })
  }

  await db.transaction(async (tx) => {
    if (moveTo) {
      // Categories first so a task and its category never sit in different
      // projects mid-transaction (the invariant resolveTaskProject enforces).
      await tx.update(schema.taskCategories).set({ projectId: moveTo }).where(inProject.categories)
      await tx.update(schema.tasks).set({ projectId: moveTo }).where(inProject.tasks)
      await tx.update(schema.longTasks).set({ projectId: moveTo }).where(inProject.longTasks)
    }

    const deleted = await tx
      .delete(schema.taskProjects)
      .where(and(eq(schema.taskProjects.id, id), eq(schema.taskProjects.userId, userId)))
      .returning({ id: schema.taskProjects.id })
    if (deleted.length === 0) throw createError({ statusCode: 404, statusMessage: 'Task project not found' })
  })

  return { ok: true, moved: categories + tasks + longTasks }
})
