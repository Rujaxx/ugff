CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"ip" text,
	CONSTRAINT "audit_log_action_check" CHECK (length(btrim("audit_log"."action")) > 0),
	CONSTRAINT "audit_log_entity_type_check" CHECK (length(btrim("audit_log"."entity_type")) > 0)
);
--> statement-breakpoint
CREATE TABLE "cash_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account" text NOT NULL,
	"direction" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"category" text NOT NULL,
	"source_type" text,
	"source_id" uuid,
	"entry_date" date NOT NULL,
	"narration" text,
	"created_by" uuid,
	"reverses_entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_entries_account_check" CHECK ("cash_entries"."account" in ('cash', 'bank')),
	CONSTRAINT "cash_entries_direction_check" CHECK ("cash_entries"."direction" in ('in', 'out')),
	CONSTRAINT "cash_entries_amount_check" CHECK ("cash_entries"."amount_paise" > 0),
	CONSTRAINT "cash_entries_category_check" CHECK ("cash_entries"."category" in ('opening', 'contribution', 'loan_out', 'loan_back', 'expense', 'adjustment')),
	CONSTRAINT "cash_entries_source_pair_check" CHECK (("cash_entries"."source_type" is null) = ("cash_entries"."source_id" is null))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"type" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"title" text,
	"body" text,
	"link" text,
	"read_at" timestamp with time zone,
	"dedupe_key" text,
	"batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_type_check" CHECK (length(btrim("notifications"."type")) > 0)
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_members_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_reverses_entry_id_cash_entries_id_fk" FOREIGN KEY ("reverses_entry_id") REFERENCES "public"."cash_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_actor_at_idx" ON "audit_log" USING btree ("actor_id","at" desc);--> statement-breakpoint
CREATE INDEX "cash_entries_account_date_idx" ON "cash_entries" USING btree ("account","entry_date","created_at");--> statement-breakpoint
CREATE INDEX "cash_entries_source_idx" ON "cash_entries" USING btree ("source_type","source_id") WHERE "cash_entries"."source_id" is not null;--> statement-breakpoint
CREATE INDEX "cash_entries_created_by_idx" ON "cash_entries" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_entries_reverses_key" ON "cash_entries" USING btree ("reverses_entry_id") WHERE "cash_entries"."reverses_entry_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_key" ON "notifications" USING btree ("dedupe_key") WHERE "notifications"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "notifications_member_unread_idx" ON "notifications" USING btree ("member_id","read_at") WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_member_created_idx" ON "notifications" USING btree ("member_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_batch_idx" ON "notifications" USING btree ("batch_id") WHERE "notifications"."batch_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "push_subscriptions_member_idx" ON "push_subscriptions" USING btree ("member_id");