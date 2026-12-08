ALTER TABLE "members" DROP CONSTRAINT "members_role_check";--> statement-breakpoint
DROP INDEX "members_one_active_owner";--> statement-breakpoint
-- Release 3: Owner is removed; the Owner becomes Chairman and the President becomes Vice Chairman.
UPDATE "members" SET "role" = 'chairman' WHERE "role" = 'owner';--> statement-breakpoint
UPDATE "members" SET "role" = 'vice_chairman' WHERE "role" = 'president';--> statement-breakpoint
CREATE UNIQUE INDEX "members_one_active_chairman" ON "members" USING btree ("role") WHERE "members"."role" = 'chairman' and "members"."status" = 'active';--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_role_check" CHECK ("members"."role" in ('chairman', 'vice_chairman', 'cashier', 'member'));