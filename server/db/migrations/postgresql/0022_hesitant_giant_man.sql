-- Task areas become task *projects*, and every category, task and long task is
-- required to live in one (project_id NOT NULL). The renames below are
-- deliberate ALTER ... RENAMEs rather than drop/create so no row is lost, and
-- the backfill in the middle gives the pre-projects rows a home before the
-- NOT NULLs are enforced. long_tasks.target_date also becomes a loose
-- target_month horizon, keeping the month each old deadline fell in.
ALTER TABLE "task_areas" RENAME TO "task_projects";--> statement-breakpoint
ALTER TABLE "long_tasks" RENAME COLUMN "area_id" TO "project_id";--> statement-breakpoint
ALTER TABLE "task_categories" RENAME COLUMN "area_id" TO "project_id";--> statement-breakpoint
ALTER TABLE "tasks" RENAME COLUMN "area_id" TO "project_id";--> statement-breakpoint
ALTER TABLE "task_projects" DROP CONSTRAINT "task_areas_user_id_name_key";--> statement-breakpoint
ALTER TABLE "long_tasks" DROP CONSTRAINT "long_tasks_area_id_task_areas_id_fk";
--> statement-breakpoint
ALTER TABLE "task_projects" DROP CONSTRAINT "task_areas_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "task_categories" DROP CONSTRAINT "task_categories_area_id_task_areas_id_fk";
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_area_id_task_areas_id_fk";
--> statement-breakpoint
DROP INDEX "long_tasks_area_id_idx";--> statement-breakpoint
DROP INDEX "task_areas_user_id_idx";--> statement-breakpoint
DROP INDEX "task_categories_area_id_idx";--> statement-breakpoint
DROP INDEX "tasks_user_id_area_id_month_idx";--> statement-breakpoint
-- Anyone holding unfiled rows but no project at all gets one to file them into.
INSERT INTO "task_projects" ("user_id", "name", "icon", "color")
SELECT DISTINCT u."user_id", 'Personal', 'i-lucide-folder', 'sky'
FROM (
	SELECT "user_id" FROM "task_categories" WHERE "project_id" IS NULL
	UNION SELECT "user_id" FROM "tasks" WHERE "project_id" IS NULL
	UNION SELECT "user_id" FROM "long_tasks" WHERE "project_id" IS NULL
) u
WHERE NOT EXISTS (SELECT 1 FROM "task_projects" p WHERE p."user_id" = u."user_id");--> statement-breakpoint
-- Unfiled rows land in the user's "Life" project when they have one (that's
-- where personal odds and ends belong), otherwise in their oldest project.
UPDATE "task_categories" c SET "project_id" = (
	SELECT p."id" FROM "task_projects" p
	WHERE p."user_id" = c."user_id"
	ORDER BY (p."name" = 'Life') DESC, p."created_at"
	LIMIT 1
) WHERE c."project_id" IS NULL;--> statement-breakpoint
UPDATE "tasks" t SET "project_id" = (
	SELECT p."id" FROM "task_projects" p
	WHERE p."user_id" = t."user_id"
	ORDER BY (p."name" = 'Life') DESC, p."created_at"
	LIMIT 1
) WHERE t."project_id" IS NULL;--> statement-breakpoint
UPDATE "long_tasks" l SET "project_id" = (
	SELECT p."id" FROM "task_projects" p
	WHERE p."user_id" = l."user_id"
	ORDER BY (p."name" = 'Life') DESC, p."created_at"
	LIMIT 1
) WHERE l."project_id" IS NULL;--> statement-breakpoint
ALTER TABLE "task_categories" ALTER COLUMN "project_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "project_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "long_tasks" ALTER COLUMN "project_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "long_tasks" ADD COLUMN "target_month" text;--> statement-breakpoint
-- An exact deadline was never the point; keep the month it fell in.
UPDATE "long_tasks" SET "target_month" = left("target_date"::text, 7) WHERE "target_date" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "long_tasks" ADD CONSTRAINT "long_tasks_project_id_task_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_projects" ADD CONSTRAINT "task_projects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_categories" ADD CONSTRAINT "task_categories_project_id_task_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_task_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "long_tasks_project_id_idx" ON "long_tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "task_projects_user_id_idx" ON "task_projects" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "task_categories_project_id_idx" ON "task_categories" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "tasks_user_id_project_id_month_idx" ON "tasks" USING btree ("user_id","project_id","month");--> statement-breakpoint
ALTER TABLE "long_tasks" DROP COLUMN "target_date";--> statement-breakpoint
ALTER TABLE "task_projects" ADD CONSTRAINT "task_projects_user_id_name_key" UNIQUE("user_id","name");
