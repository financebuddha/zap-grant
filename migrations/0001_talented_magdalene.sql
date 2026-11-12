CREATE TABLE "zg_role_parents" (
	"child_role_id" uuid NOT NULL,
	"parent_role_id" uuid NOT NULL,
	CONSTRAINT "zg_role_parents_child_role_id_parent_role_id_pk" PRIMARY KEY("child_role_id","parent_role_id"),
	CONSTRAINT "zg_role_parents_no_self_reference" CHECK ("zg_role_parents"."child_role_id" <> "zg_role_parents"."parent_role_id")
);
--> statement-breakpoint
ALTER TABLE "zg_role_parents" ADD CONSTRAINT "zg_role_parents_child_role_id_roles_id_fk" FOREIGN KEY ("child_role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zg_role_parents" ADD CONSTRAINT "zg_role_parents_parent_role_id_roles_id_fk" FOREIGN KEY ("parent_role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;