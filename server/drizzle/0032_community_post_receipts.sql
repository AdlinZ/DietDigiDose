CREATE TABLE "community_post_create_requests" (
	"user_id" integer NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"post_id" integer,
	CONSTRAINT "community_post_create_requests_pkey" PRIMARY KEY("user_id","request_key")
);
--> statement-breakpoint
ALTER TABLE "community_post_create_requests" ADD CONSTRAINT "community_post_create_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_post_create_requests" ADD CONSTRAINT "community_post_create_requests_post_id_community_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."community_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_community_post_request_post" ON "community_post_create_requests" USING btree ("post_id");