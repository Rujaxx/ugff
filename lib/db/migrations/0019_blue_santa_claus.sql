CREATE TABLE "proposal_voters" (
	"proposal_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	CONSTRAINT "proposal_voters_proposal_id_member_id_pk" PRIMARY KEY("proposal_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "proposal_votes" (
	"proposal_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"choice" text NOT NULL,
	"voted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_votes_proposal_id_member_id_pk" PRIMARY KEY("proposal_id","member_id"),
	CONSTRAINT "proposal_votes_choice_check" CHECK ("proposal_votes"."choice" in ('yes', 'no', 'abstain'))
);
--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"quorum_percent" integer DEFAULT 50 NOT NULL,
	"approval_percent" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"result" text,
	"eligible_count" integer NOT NULL,
	"yes_count" integer,
	"no_count" integer,
	"abstain_count" integer,
	"settled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_status_check" CHECK ("proposals"."status" in ('open', 'closed')),
	CONSTRAINT "proposals_result_check" CHECK (("proposals"."status" = 'open' and "proposals"."result" is null) or ("proposals"."status" = 'closed' and "proposals"."result" in ('passed', 'not_passed', 'expired'))),
	CONSTRAINT "proposals_percent_check" CHECK ("proposals"."quorum_percent" between 1 and 100 and "proposals"."approval_percent" between 1 and 99),
	CONSTRAINT "proposals_window_check" CHECK ("proposals"."closes_at" > "proposals"."opens_at")
);
--> statement-breakpoint
ALTER TABLE "proposal_voters" ADD CONSTRAINT "proposal_voters_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_voters" ADD CONSTRAINT "proposal_voters_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_votes" ADD CONSTRAINT "proposal_votes_proposal_id_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_votes" ADD CONSTRAINT "proposal_votes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_created_by_members_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposal_voters_member_idx" ON "proposal_voters" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "proposal_votes_member_idx" ON "proposal_votes" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "proposals_status_closes_idx" ON "proposals" USING btree ("status","closes_at");--> statement-breakpoint
CREATE INDEX "proposals_created_by_idx" ON "proposals" USING btree ("created_by");--> statement-breakpoint
-- Who may vote and what they voted are history: insert-only.
CREATE TRIGGER proposal_voters_insert_only
  BEFORE UPDATE OR DELETE ON proposal_voters
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
--> statement-breakpoint
CREATE TRIGGER proposal_votes_insert_only
  BEFORE UPDATE OR DELETE ON proposal_votes
  FOR EACH ROW EXECUTE FUNCTION ugff_forbid_modify();
