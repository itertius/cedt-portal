CREATE TABLE "nisitez_form" (
	"user_id" text NOT NULL,
	"uuid" text NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"sent_on" date,
	"answered" boolean DEFAULT false NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nisitez_form_user_id_uuid_pk" PRIMARY KEY("user_id","uuid")
);
--> statement-breakpoint
ALTER TABLE "nisitez_form" ADD CONSTRAINT "nisitez_form_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;