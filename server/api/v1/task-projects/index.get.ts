import { db } from '@nuxthub/db'

// Creation order, not name order: these render as the tab bar on the tasks page,
// where the order the user set them up in reads more naturally than alphabetical.
// The first one is also the fallback the client lands on when no tab is chosen.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId

  return db.query.taskProjects.findMany({
    where: (p, { eq }) => eq(p.userId, userId),
    orderBy: (p, { asc }) => [asc(p.createdAt)],
  })
})
