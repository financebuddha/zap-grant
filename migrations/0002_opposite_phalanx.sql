CREATE TABLE "zg_module_field_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_key" text NOT NULL,
	"field_key" text NOT NULL,
	"table_name" text NOT NULL,
	"column_name" text NOT NULL,
	CONSTRAINT "zg_module_field_catalog_module_key_field_key_unique" UNIQUE("module_key","field_key")
);
--> statement-breakpoint
ALTER TABLE "zg_module_field_catalog" ADD CONSTRAINT "zg_module_field_catalog_module_key_modules_key_fk" FOREIGN KEY ("module_key") REFERENCES "public"."modules"("key") ON DELETE no action ON UPDATE no action;