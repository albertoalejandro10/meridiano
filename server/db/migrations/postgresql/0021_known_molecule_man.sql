CREATE TABLE "task_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"icon" text,
	"color" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "task_areas_user_id_name_key" UNIQUE("user_id","name")
);
--> statement-breakpoint
ALTER TABLE "long_tasks" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "task_categories" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "task_areas" ADD CONSTRAINT "task_areas_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_areas_user_id_idx" ON "task_areas" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "long_tasks" ADD CONSTRAINT "long_tasks_area_id_task_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."task_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_categories" ADD CONSTRAINT "task_categories_area_id_task_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."task_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_area_id_task_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."task_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "long_tasks_area_id_idx" ON "long_tasks" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "task_categories_area_id_idx" ON "task_categories" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "tasks_user_id_area_id_month_idx" ON "tasks" USING btree ("user_id","area_id","month");