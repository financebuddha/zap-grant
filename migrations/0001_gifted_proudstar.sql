CREATE TABLE "module_field_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_key" text NOT NULL,
	"field_key" text NOT NULL,
	"table_name" text NOT NULL,
	"column_name" text NOT NULL,
	CONSTRAINT "module_field_catalog_module_key_field_key_unique" UNIQUE("module_key","field_key")
);
--> statement-breakpoint
CREATE TABLE "role_parents" (
	"child_role_id" uuid NOT NULL,
	"parent_role_id" uuid NOT NULL,
	CONSTRAINT "role_parents_child_role_id_parent_role_id_pk" PRIMARY KEY("child_role_id","parent_role_id"),
	CONSTRAINT "role_parents_no_self_reference" CHECK ("role_parents"."child_role_id" <> "role_parents"."parent_role_id")
);
--> statement-breakpoint
ALTER TABLE "module_field_catalog" ADD CONSTRAINT "module_field_catalog_module_key_modules_key_fk" FOREIGN KEY ("module_key") REFERENCES "public"."modules"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_parents" ADD CONSTRAINT "role_parents_child_role_id_roles_id_fk" FOREIGN KEY ("child_role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_parents" ADD CONSTRAINT "role_parents_parent_role_id_roles_id_fk" FOREIGN KEY ("parent_role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;