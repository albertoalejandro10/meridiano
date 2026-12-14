ALTER TABLE "account_reconciliations" ALTER COLUMN "stated_balance" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "initial_balance" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "initial_balance" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "budget_incomes" ALTER COLUMN "amount" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "amount" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "target_amount" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "recurring_transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "shopping_list_items" ALTER COLUMN "unit_price" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "amount" SET DATA TYPE numeric(24, 8);--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "income" SET DATA TYPE numeric(24, 8);