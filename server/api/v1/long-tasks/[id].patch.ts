import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { longTaskUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, longTaskUpdateSchema.parse)

  assertNotEmpty(body)

  const existing = await db.query.longTasks.findFirst({
    where: (lt, { and, eq }) => and(eq(lt.id, id), eq(lt.userId, userId)),
  })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Long task not found' })

  // Same rule as monthly tasks: the project follows the category when there is one.
  const mergedProjectId = body.projectId !== undefined || body.categoryId !== undefined
    ? await resolveTaskProject(
        userId,
        (body.categoryId === undefined ? existing.categoryId : body.categoryId) ?? null,
        body.projectId ?? existing.projectId,
      )
    : undefined

  const { targetMonth, done, ...rest } = body
  const [updated] = await db
    .update(schema.longTasks)
    .set({
      ...rest,
      ...(mergedProjectId !== undefined && { projectId: mergedProjectId }),
      ...(targetMonth !== undefined && { targetMonth: targetMonth ?? null }),
      // completedAt is server-managed: stamped on the false→true transition,
      // cleared on true→false, untouched otherwise.
      ...(done !== undefined && done !== existing.done && {
        done,
        completedAt: done ? new Date() : null,
      }),
    })
    .where(and(eq(schema.longTasks.id, id), eq(schema.longTasks.userId, userId)))
    .returning()

  return updated
})
