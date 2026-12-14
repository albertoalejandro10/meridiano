import { db } from '@nuxthub/db'

// Postgres unique-violation → 409 so a duplicate task-category name surfaces
// as a friendly conflict instead of a 500. Drizzle may wrap the driver error,
// so check the cause chain too.
export function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string, cause?: { code?: string } } | null)
  return code?.code === '23505' || code?.cause?.code === '23505'
}

// A monthly task may link to a long task as its next action — the link target
// must belong to the same user (the FK alone can't enforce that).
export async function assertLongTaskOwnership(userId: string, longTaskId: string) {
  const longTask = await db.query.longTasks.findFirst({
    where: (lt, { and, eq }) => and(eq(lt.id, longTaskId), eq(lt.userId, userId)),
    columns: { id: true },
  })
  if (!longTask) throw createError({ statusCode: 404, statusMessage: 'Long task not found' })
}

// Same reasoning for the project a task or category is filed under.
export async function assertTaskProjectOwnership(userId: string, projectId: string) {
  const project = await db.query.taskProjects.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, projectId), eq(p.userId, userId)),
    columns: { id: true },
  })
  if (!project) throw createError({ statusCode: 404, statusMessage: 'Task project not found' })
}

/**
 * The user's own task category, or 404. Returns the row (not void) because
 * callers need its `projectId`: a task's project follows its category, so the
 * same lookup that proves ownership also supplies the project to store.
 */
export async function requireOwnTaskCategory(userId: string, categoryId: string) {
  const category = await db.query.taskCategories.findFirst({
    where: (c, { and, eq }) => and(eq(c.id, categoryId), eq(c.userId, userId)),
    columns: { id: true, projectId: true },
  })
  if (!category) throw createError({ statusCode: 404, statusMessage: 'Task category not found' })
  return category
}

/**
 * Resolve the project a task or long task should be stored under.
 *
 * A categorized task inherits its category's project — a topic in "Work" can't
 * hold a "Life" task, and letting the client send both would let the two columns
 * drift. Every task has one either way, which is what keeps the partition total:
 * the tab bar has no "All" or "Unassigned" to fall through to.
 */
export async function resolveTaskProject(
  userId: string,
  categoryId: string | null,
  projectId: string,
): Promise<string> {
  if (categoryId) return (await requireOwnTaskCategory(userId, categoryId)).projectId
  await assertTaskProjectOwnership(userId, projectId)
  return projectId
}
