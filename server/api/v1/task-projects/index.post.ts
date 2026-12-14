import { db, schema } from '@nuxthub/db'
import { taskProjectSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const body = await readValidatedBody(event, taskProjectSchema.parse)

  try {
    const [project] = await db
      .insert(schema.taskProjects)
      .values({ ...body, userId })
      .returning()
    return project
  }
  catch (err) {
    if (isUniqueViolation(err)) {
      throw createError({ statusCode: 409, statusMessage: 'Project name already in use' })
    }
    throw err
  }
})
