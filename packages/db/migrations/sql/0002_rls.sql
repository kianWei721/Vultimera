-- ============================================================
-- 0002_rls.sql —— 租户隔离与业务约束（只做三件事）
--   1) 建应用角色 app_rw 并授权
--   2) 对 14 张租户表启用 RLS + 挂租户隔离策略
--   3) 建 3 个触发器 + 2 个报表视图
--
-- 前提：表已由 `prisma migrate deploy` 创建（Prisma @@map 出来的列名与本文一致）
-- 幂等：角色 IF NOT EXISTS；策略/触发器先 DROP IF EXISTS；视图 OR REPLACE
-- 调用：pnpm db:rls  （见 packages/db/scripts/apply-rls.ts）
-- ============================================================

-- ---------- 1. 应用角色 ----------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw NOINHERIT;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;

-- ---------- 2. RLS：租户隔离 ----------
-- 应用查询前须通过 withTenant 在事务内设置 app.tenant_id。
-- 忘了设 → current_setting 返回 NULL → 策略不成立 → 0 行（fail-closed，不串数据）
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'tenant_members', 'tenant_invites',
    'credit_accounts', 'credit_ledger',
    'tasks', 'generation_costs', 'assets',
    'store_purchases',
    'distributors', 'distributor_bindings',
    'commission_orders', 'payouts',
    'audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON %I
        USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $f$, t);
  END LOOP;
END $$;

-- store_products 特殊：tenant_id 可为 NULL 表示「系统商品」，对本租户可见
ALTER TABLE store_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_products FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS store_visible ON store_products;
CREATE POLICY store_visible ON store_products FOR SELECT
  USING      (tenant_id IS NULL
              OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- 系统商品可读；应用角色只能写当前租户原有或新建的商品。
DROP POLICY IF EXISTS store_tenant_write ON store_products;
CREATE POLICY store_tenant_write ON store_products FOR ALL
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- 全局表不加 RLS：users / tenants / model_providers / model_routes
-- （它们按 id 直接访问，且 tenants.id 本身就是要隔离的键）

-- ---------- 3. 触发器 ----------

-- 3.1 积分余额不许为负
CREATE OR REPLACE FUNCTION trg_credit_nonneg() RETURNS trigger AS $$
BEGIN
  IF NEW.balance < 0 OR NEW.frozen < 0 THEN
    RAISE EXCEPTION 'credit balance cannot be negative: %', NEW.tenant_id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS credit_nonneg ON credit_accounts;
CREATE TRIGGER credit_nonneg BEFORE UPDATE ON credit_accounts
  FOR EACH ROW EXECUTE FUNCTION trg_credit_nonneg();

-- 3.2 账本与余额必须恒等（写入时校验，防「账平不了」）
-- ⚠️ 该触发器读 credit_accounts，所以插入 ledger 时必须已 SET app.tenant_id
CREATE OR REPLACE FUNCTION trg_ledger_balance_check() RETURNS trigger AS $$
DECLARE b bigint;
BEGIN
  SELECT balance INTO b FROM credit_accounts WHERE tenant_id = NEW.tenant_id;
  IF b IS NULL OR b <> NEW.balance_after THEN
    RAISE EXCEPTION 'ledger balance mismatch: ledger=% account=%', NEW.balance_after, b;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ledger_balance_check ON credit_ledger;
CREATE TRIGGER ledger_balance_check AFTER INSERT ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION trg_ledger_balance_check();

-- 3.3 分销防自买自返
CREATE OR REPLACE FUNCTION trg_commission_no_selfbuy() RETURNS trigger AS $$
DECLARE d_user uuid;
BEGIN
  SELECT user_id INTO d_user FROM distributors WHERE id = NEW.distributor_id;
  IF d_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM distributor_bindings b
    WHERE b.tenant_id = NEW.tenant_id
      AND b.distributor_id = NEW.distributor_id
      AND b.buyer_user_id = d_user
  ) THEN
    RAISE EXCEPTION 'self-purchase commission blocked';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS commission_no_selfbuy ON commission_orders;
CREATE TRIGGER commission_no_selfbuy BEFORE INSERT ON commission_orders
  FOR EACH ROW EXECUTE FUNCTION trg_commission_no_selfbuy();

-- ---------- 4. 报表视图（C5 用）----------
CREATE OR REPLACE VIEW v_margin_daily AS
SELECT
  c.tenant_id,
  date_trunc('day', c.created_at)               AS day,
  c.provider_id,
  c.model_id,
  SUM(c.images)                                 AS images,
  SUM(c.cost_cny)                               AS cost_cny,
  SUM(c.sell_points) / 10.0                     AS revenue_cny,
  SUM(c.sell_points) / 10.0 - SUM(c.cost_cny)   AS gross_profit_cny,
  ROUND(
    (SUM(c.sell_points) / 10.0 - SUM(c.cost_cny))
    / NULLIF(SUM(c.sell_points) / 10.0, 0) * 100, 2
  )                                             AS margin_pct,
  ROUND(AVG(c.latency_ms))                      AS avg_latency_ms
FROM generation_costs c
GROUP BY 1, 2, 3, 4;

CREATE OR REPLACE VIEW v_distributor_daily AS
SELECT
  o.tenant_id,
  o.distributor_id,
  date_trunc('day', o.created_at)                                          AS day,
  o.level,
  COUNT(*)                                                                 AS orders,
  SUM(o.base_points)                                                       AS base_points,
  SUM(o.commission_pts)                                                    AS commission_pts,
  SUM(CASE WHEN o.status = 'settled' THEN o.commission_pts ELSE 0 END)     AS settled_pts,
  SUM(CASE WHEN o.status = 'frozen'  THEN o.commission_pts ELSE 0 END)     AS frozen_pts
FROM commission_orders o
GROUP BY 1, 2, 3, 4;
