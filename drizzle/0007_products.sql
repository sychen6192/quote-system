CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"unit" text,
	"unit_price" bigint,
	"currency" text NOT NULL,
	"is_taxable" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "products_identity_unique" ON "products" USING btree (lower(btrim("name")),md5(lower(btrim(coalesce("description", '')))),"currency");