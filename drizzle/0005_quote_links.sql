CREATE TABLE "quote_answers" (
	"id" serial PRIMARY KEY NOT NULL,
	"quote_id" integer NOT NULL,
	"decision" text NOT NULL,
	"name" text,
	"comment" text,
	"signature" jsonb,
	"in_person" boolean DEFAULT false NOT NULL,
	"ip" text,
	"user_agent" text,
	"withdrawn_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_links" (
	"quote_id" integer PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"created_by" integer,
	"origin" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp,
	CONSTRAINT "quote_links_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "quote_answers" ADD CONSTRAINT "quote_answers_quote_id_quotations_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_links" ADD CONSTRAINT "quote_links_quote_id_quotations_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_links" ADD CONSTRAINT "quote_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_answers_quote_id_idx" ON "quote_answers" USING btree ("quote_id","id");