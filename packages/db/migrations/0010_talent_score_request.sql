CREATE TABLE "talent_score_request" (
	"user_id" text NOT NULL,
	"id" integer NOT NULL,
	"semester_id" integer NOT NULL,
	"topic" text NOT NULL,
	"category" text,
	"score" double precision,
	"step" integer NOT NULL,
	"request_updated_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "talent_score_request_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "talent_score_request" ADD CONSTRAINT "talent_score_request_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;