CREATE TABLE "boot_profile_snapshots" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"source_node" text DEFAULT 'pve' NOT NULL,
	"ram_pool_gib" integer NOT NULL,
	"ram_pool_mib" integer NOT NULL,
	"ram_pool_source" text NOT NULL,
	"default_profile" text NOT NULL,
	"profiles" jsonb NOT NULL,
	"synced_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
