DROP TABLE "recurring_occurrences" CASCADE;--> statement-breakpoint
ALTER TABLE "recurring_transactions" DROP COLUMN "cadence";--> statement-breakpoint
DROP TYPE "public"."recurring_cadence";--> statement-breakpoint
DROP TYPE "public"."recurring_occurrence_status";