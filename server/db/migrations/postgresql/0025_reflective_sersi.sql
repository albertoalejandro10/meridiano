-- Retire the USD-pegged stablecoins: USDT/USDC/DAI/USD1 stop being currencies
-- and their rows become plain USD.
--
-- They were $1 by construction, so amounts carry over 1:1 (both sides are
-- 2-decimal and the columns are numeric(24,8), so nothing is rounded) and the
-- exchange now lives in the account NAME instead of the ticker.
--
-- HAND-EDITED on top of `nuxt db generate` output. Two changes, both required:
--   1. this data rewrite is prepended — the generated type swap ends with
--      `USING "currency"::"public"."currency"`, which throws
--      `invalid input value for enum currency: "USDT"` on any surviving row;
--   2. `DROP TYPE` became `DROP TYPE IF EXISTS`.
--
-- @nuxthub/core runs these statements ONE AT A TIME with no surrounding
-- transaction, and re-runs the whole file if any statement fails. So every
-- statement below is independently safe and idempotent on a second pass, and
-- 'USD' is written as a bare literal (never `'USD'::"public"."currency"`) so it
-- still assigns correctly when a re-run finds the column already widened to text.

-- Keep the platform legible on accounts that were only distinguishable by their
-- ticker ("Binance" + USDT and "Chase" + USD both become USD otherwise). Runs
-- before the currency UPDATE, which is where the old ticker still lives.
-- Drop this statement if you would rather rename by hand.
UPDATE "accounts"
SET "name" = "name" || ' · ' || "currency"::text
WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1')
  AND position("currency"::text in upper("name")) = 0;--> statement-breakpoint

UPDATE "accounts" SET "currency" = 'USD' WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1');--> statement-breakpoint

-- transactions.currency is denormalised: it is copied from the account at insert
-- time and never re-derived, so it must be rewritten independently.
UPDATE "transactions" SET "currency" = 'USD' WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1');--> statement-breakpoint

-- goals: no uniqueness on (user_id, currency), so a plain rewrite. goal_accounts
-- needs no fixup — the rule in server/utils/goals.ts means a USDT goal could
-- only ever link USDT accounts, and both sides move to USD together.
UPDATE "goals" SET "currency" = 'USD' WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1');--> statement-breakpoint

UPDATE "users" SET "income_currency" = 'USD' WHERE "income_currency" IN ('USDT', 'USDC', 'DAI', 'USD1');--> statement-breakpoint

-- budgets: UNIQUE (user_id, category_id, currency). A user holding both a USD
-- and a USDT budget for one category would collide, as would two stablecoin
-- budgets for the same category. Merge by SUMMING into the USD row, creating it
-- when absent — both rows were monthly limits on the same dollar-equivalent
-- spending, so the combined limit is the faithful reading.
--
-- DELETE ... RETURNING feeds the INSERT in ONE statement deliberately: there is
-- no transaction, so two statements could be applied separately and a re-run
-- would double-add. Safe because the deleted keys (…,'USDT') and the inserted
-- key (…,'USD') are disjoint, so the delete never races its own conflict target.
WITH removed AS (
  DELETE FROM "budgets"
  WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1')
  RETURNING "user_id", "category_id", "amount", "created_at"
), merged AS (
  SELECT "user_id", "category_id", SUM("amount") AS "amount", MIN("created_at") AS "created_at"
  FROM removed GROUP BY "user_id", "category_id"
)
INSERT INTO "budgets" ("user_id", "category_id", "currency", "amount", "created_at", "updated_at")
SELECT "user_id", "category_id", 'USD', "amount", "created_at", now() FROM merged
ON CONFLICT ON CONSTRAINT "budgets_user_id_category_id_currency_key"
DO UPDATE SET "amount" = "budgets"."amount" + EXCLUDED."amount", "updated_at" = now();--> statement-breakpoint

-- budget_incomes: PRIMARY KEY (user_id, currency). Same collision, same merge.
WITH removed AS (
  DELETE FROM "budget_incomes"
  WHERE "currency" IN ('USDT', 'USDC', 'DAI', 'USD1')
  RETURNING "user_id", "amount"
), merged AS (
  SELECT "user_id", SUM("amount") AS "amount" FROM removed GROUP BY "user_id"
)
INSERT INTO "budget_incomes" ("user_id", "currency", "amount", "updated_at")
SELECT "user_id", 'USD', "amount", now() FROM merged
ON CONFLICT ON CONSTRAINT "budget_incomes_user_id_currency_pk"
DO UPDATE SET "amount" = "budget_incomes"."amount" + EXCLUDED."amount", "updated_at" = now();--> statement-breakpoint

-- ↓↓↓ `npx nuxt db generate` output below, unmodified except DROP TYPE IF EXISTS.
ALTER TABLE "accounts" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "currency" SET DEFAULT 'USD'::text;--> statement-breakpoint
ALTER TABLE "budget_incomes" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "currency" SET DEFAULT 'USD'::text;--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "currency" SET DEFAULT 'USD'::text;--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "income_currency" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."currency";--> statement-breakpoint
CREATE TYPE "public"."currency" AS ENUM('USD', 'VES', 'EUR', 'BTC', 'ETH', 'SOL', 'BNB');--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "currency" SET DEFAULT 'USD'::"public"."currency";--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "currency" SET DATA TYPE "public"."currency" USING "currency"::"public"."currency";--> statement-breakpoint
ALTER TABLE "budget_incomes" ALTER COLUMN "currency" SET DATA TYPE "public"."currency" USING "currency"::"public"."currency";--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "currency" SET DEFAULT 'USD'::"public"."currency";--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "currency" SET DATA TYPE "public"."currency" USING "currency"::"public"."currency";--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "currency" SET DEFAULT 'USD'::"public"."currency";--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "currency" SET DATA TYPE "public"."currency" USING "currency"::"public"."currency";--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "currency" SET DATA TYPE "public"."currency" USING "currency"::"public"."currency";--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "income_currency" SET DATA TYPE "public"."currency" USING "income_currency"::"public"."currency";
