import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { taskProjectUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, taskProjectUpdateSchema.parse)

  assertNotEmpty(body)

  try {
    const [updated] = await db
      .update(schema.taskProjects)
      .set(body)
      .where(and(eq(schema.taskProjects.id, id), eq(schema.taskProjects.userId, userId)))
      .returning()
    if (!updated) throw createError({ statusCode: 404, statusMessage: 'Task project not found' })

    return updated
  }
  catch (err) {
    if (isUniqueViolation(err)) {
      throw createError({ statusCode: 409, statusMessage: 'Project name already in use' })
    }
    throw err
  }
})
