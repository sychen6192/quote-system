ALTER TABLE "quotations" ADD COLUMN "create_key" text;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_create_key_unique" UNIQUE("create_key");