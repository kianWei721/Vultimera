-- CreateTable
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'basic',
    "status" TEXT NOT NULL DEFAULT 'active',
    "config" JSONB NOT NULL DEFAULT '{}',
    "price_override" JSONB NOT NULL DEFAULT '{}',
    "seat_limit" INTEGER NOT NULL DEFAULT 5,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "password_hash" TEXT,
    "nickname" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "status" TEXT NOT NULL DEFAULT 'active',
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "permanent_access" BOOLEAN NOT NULL DEFAULT false,
    "access_card_purchased" BOOLEAN NOT NULL DEFAULT false,
    "membership_plan_id" TEXT NOT NULL DEFAULT 'none',

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_members" (
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'designer',
    "department" TEXT,
    "point_quota" INTEGER,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_members_pkey" PRIMARY KEY ("tenant_id","user_id")
);

-- CreateTable
CREATE TABLE "model_providers" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "auth_type" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "health_score" DOUBLE PRECISION NOT NULL DEFAULT 100,

    CONSTRAINT "model_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_routes" (
    "id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "price_points" INTEGER NOT NULL,
    "cost_per_image" DECIMAL(8,4) NOT NULL,
    "price_override" JSONB NOT NULL DEFAULT '{}',
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "model_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_accounts" (
    "tenant_id" UUID NOT NULL,
    "balance" BIGINT NOT NULL DEFAULT 0,
    "frozen" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_accounts_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "credit_ledger" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "kind" TEXT NOT NULL,
    "delta" BIGINT NOT NULL,
    "balance_after" BIGINT NOT NULL,
    "ref_type" TEXT,
    "ref_id" TEXT,
    "idem_key" TEXT,
    "memo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "workflow_id" TEXT,
    "step_id" TEXT,
    "route_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "prompt" TEXT,
    "aspect_ratio" TEXT,
    "image_size" TEXT,
    "generate_count" INTEGER NOT NULL DEFAULT 1,
    "ref_urls" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "points_reserved" INTEGER NOT NULL DEFAULT 0,
    "points_charged" INTEGER NOT NULL DEFAULT 0,
    "provider_task" TEXT,
    "error_code" TEXT,
    "idem_key" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_costs" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "provider_id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "image_size" TEXT,
    "images" INTEGER NOT NULL DEFAULT 1,
    "cost_cny" DECIMAL(10,4) NOT NULL,
    "sell_points" INTEGER NOT NULL,
    "margin_points" INTEGER NOT NULL,
    "latency_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "task_id" UUID,
    "folder" TEXT NOT NULL DEFAULT '/',
    "storage_key" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "bytes" BIGINT,
    "sha256" TEXT,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflows" (
    "id" TEXT NOT NULL,
    "tenant_id" UUID,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "summary" TEXT,
    "cover_image" TEXT,
    "demo_video" TEXT,
    "status" TEXT NOT NULL DEFAULT 'published',
    "built_in_version" TEXT,
    "sort_weight" INTEGER NOT NULL DEFAULT 0,
    "unlock_price_points" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_steps" (
    "id" TEXT NOT NULL,
    "workflow_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "sequence_label" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "visible_prompt" TEXT NOT NULL,
    "server_prompt" TEXT,
    "has_server_prompt" BOOLEAN NOT NULL DEFAULT true,
    "allow_user_prompt_input" BOOLEAN NOT NULL DEFAULT false,
    "step_kind" TEXT NOT NULL DEFAULT 'generate',
    "model_id" TEXT NOT NULL,
    "model_route_id" TEXT NOT NULL,
    "aspect_ratio" TEXT NOT NULL,
    "image_size" TEXT NOT NULL,
    "generate_count" INTEGER NOT NULL DEFAULT 1,
    "depends_on" TEXT[],
    "quality_label" TEXT,
    "instruction" TEXT,
    "scene_candidates" TEXT[],
    "pose_candidates" TEXT[],
    "recovery_confidence" TEXT,

    CONSTRAINT "workflow_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "workflow_id" TEXT NOT NULL,
    "title" TEXT,
    "status" TEXT NOT NULL DEFAULT 'running',
    "current_step_id" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "step_states" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "workflow_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_products" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "cover_url" TEXT,
    "base_points" INTEGER NOT NULL DEFAULT 0,
    "pro_points" INTEGER NOT NULL DEFAULT 0,
    "asset_urls" JSONB NOT NULL DEFAULT '[]',
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "store_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recharge_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount_cny" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "bonus_points" INTEGER NOT NULL DEFAULT 0,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "out_trade_no" TEXT NOT NULL,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recharge_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cdkeys" (
    "id" UUID NOT NULL,
    "batch_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "workflow_ids" TEXT[],
    "max_uses" INTEGER NOT NULL DEFAULT 1,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cdkeys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "distributors" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID,
    "code" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "parent_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "rate" DECIMAL(5,4) NOT NULL DEFAULT 0.15,
    "settlement_days" INTEGER NOT NULL DEFAULT 7,
    "device_fp" TEXT,
    "pay_fp" TEXT,

    CONSTRAINT "distributors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "order_ref" TEXT NOT NULL,
    "distributor_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "base_points" INTEGER NOT NULL,
    "rate" DECIMAL(5,4) NOT NULL,
    "commission_pts" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'frozen',
    "settle_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" UUID,
    "user_id" UUID,
    "action" TEXT NOT NULL,
    "target" TEXT,
    "ip" TEXT,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_invites" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'designer',
    "max_uses" INTEGER NOT NULL DEFAULT 1,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_purchases" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "points_paid" INTEGER NOT NULL,
    "purchased_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "distributor_bindings" (
    "id" BIGSERIAL NOT NULL,
    "tenant_id" UUID NOT NULL,
    "distributor_id" UUID NOT NULL,
    "buyer_user_id" UUID NOT NULL,
    "channel" TEXT,
    "bound_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "distributor_bindings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "distributor_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "cny" DECIMAL(10,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "credit_ledger_idem_key_key" ON "credit_ledger"("idem_key");

-- CreateIndex
CREATE INDEX "credit_ledger_tenant_id_created_at_idx" ON "credit_ledger"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "tasks_idem_key_key" ON "tasks"("idem_key");

-- CreateIndex
CREATE INDEX "tasks_tenant_id_created_at_idx" ON "tasks"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "tasks_status_idx" ON "tasks"("status");

-- CreateIndex
CREATE INDEX "generation_costs_tenant_id_created_at_idx" ON "generation_costs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "assets_tenant_id_folder_created_at_idx" ON "assets"("tenant_id", "folder", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "workflow_steps_workflow_id_seq_key" ON "workflow_steps"("workflow_id", "seq");

-- CreateIndex
CREATE INDEX "workflow_runs_tenant_id_user_id_idx" ON "workflow_runs"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_products_tenant_id_code_key" ON "store_products"("tenant_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "recharge_orders_out_trade_no_key" ON "recharge_orders"("out_trade_no");

-- CreateIndex
CREATE UNIQUE INDEX "cdkeys_code_key" ON "cdkeys"("code");

-- CreateIndex
CREATE UNIQUE INDEX "distributors_code_key" ON "distributors"("code");

-- CreateIndex
CREATE UNIQUE INDEX "commission_orders_order_ref_distributor_id_level_key" ON "commission_orders"("order_ref", "distributor_id", "level");

-- CreateIndex
CREATE INDEX "audit_logs_tenant_id_created_at_idx" ON "audit_logs"("tenant_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "tenant_invites_code_key" ON "tenant_invites"("code");

-- CreateIndex
CREATE INDEX "tenant_invites_tenant_id_idx" ON "tenant_invites"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_purchases_tenant_id_user_id_product_id_key" ON "store_purchases"("tenant_id", "user_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "distributor_bindings_tenant_id_buyer_user_id_key" ON "distributor_bindings"("tenant_id", "buyer_user_id");

-- AddForeignKey
ALTER TABLE "tenant_members" ADD CONSTRAINT "tenant_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_members" ADD CONSTRAINT "tenant_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "model_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_steps" ADD CONSTRAINT "workflow_steps_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;
