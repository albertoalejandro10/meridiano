import type { CryptoPrice } from '~~/server/utils/cryptoPrices'

// USD value of every crypto currency the app knows about.
//
// The `.catch` is the whole degradation story: when the feed is down this
// returns `{}` rather than an error, and a coin missing from the map keeps its
// own currency bucket downstream instead of being valued at a guess. The route
// itself therefore never 500s, and the client needs no error branch.
export default defineEventHandler(async () => {
  return await getCryptoPrices().catch(() => ({} as Record<string, CryptoPrice>))
})
