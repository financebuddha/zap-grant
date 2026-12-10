-- Hand-maintained, not drizzle-kit-generated: Drizzle can't generate function
-- or trigger DDL (see src/adapters/backends/pg-schema.ts's auditColumns comment and the
-- README section "Created/updated metadata") — same "one piece of DDL this schema file
-- can't express on its own" precedent as migrations/0000_init.sql's
-- hand-maintained users(id) foreign key.
--
-- zg_current_caller_id() must exist before the ADD COLUMN ... DEFAULT
-- statements below, since Postgres resolves a column default expression at
-- ALTER TABLE time.
CREATE OR REPLACE FUNCTION "public"."zg_current_caller_id"() RETURNS uuid
LANGUAGE sql
STABLE
AS $fn$
  SELECT CASE
    WHEN current_setting('zapgrant.user_id', true) ~* '^[0-9a-f-]{36}$'
    THEN current_setting('zapgrant.user_id', true)::uuid
  END;
$fn$;
--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "module_field_catalog" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "module_field_catalog" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "module_field_catalog" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "module_field_catalog" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "modules" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "modules" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "modules" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "modules" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "role_parents" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "role_parents" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "role_parents" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "role_parents" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();--> statement-breakpoint
-- Hand-maintained (see note at top of file): the shared BEFORE UPDATE
-- trigger function, and one CREATE TRIGGER per table, for created/updated
-- metadata (README, "Created/updated metadata"). Insert-time values are handled entirely
-- by the column defaults above; this trigger only re-stamps on UPDATE.
CREATE OR REPLACE FUNCTION "public"."zg_set_audit_columns"() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.created_by := OLD.created_by;
  NEW.updated_at := now();
  NEW.updated_by := "public"."zg_current_caller_id"();
  RETURN NEW;
END;
$fn$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."orgs";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."orgs"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."departments";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."departments"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."modules";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."modules"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."roles";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."roles"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."grants";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."grants"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."assignments";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."assignments"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."role_parents";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."role_parents"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."module_field_catalog";
CREATE TRIGGER "zg_audit_columns"
  BEFORE UPDATE ON "public"."module_field_catalog"
  FOR EACH ROW EXECUTE FUNCTION "public"."zg_set_audit_columns"();
