-- ============================================================
-- 0003_multitenant_rls.sql —— T17 多租户全表 RLS 补全与 app_rw 授权
--
-- 说明：0002_rls.sql 保持不动（维持 check-sql-consistency.mjs 校验基线），
--       本脚本幂等补齐后续迁移新增及工作流表的强制 RLS，并刷新 app_rw 权限。
-- ============================================================

-- 1. 严格租户表：补全 workflow_runs / recharge_orders / cdkey_redemptions / workflow_grants
DO $$
DECLARE
  t text;
  tbls text[] := ARRAY[
    'workflow_runs',
    'recharge_orders',
    'cdkey_redemptions',
    'workflow_grants'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
    EXECUTE format($f$
      CREATE POLICY tenant_isolation ON %I
        USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $f$, t);
  END LOOP;
END $$;

-- 2. workflows：系统工作流只读可见，租户工作流严格隔离
ALTER TABLE workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workflows_select ON workflows;
CREATE POLICY workflows_select ON workflows
  FOR SELECT
  USING (
    tenant_id IS NULL
    OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
DROP POLICY IF EXISTS workflows_write ON workflows;
CREATE POLICY workflows_write ON workflows
  FOR ALL
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- 3. workflow_steps：随所属 workflows 隔离
ALTER TABLE workflow_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_steps FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workflow_steps_select ON workflow_steps;
CREATE POLICY workflow_steps_select ON workflow_steps
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM workflows w
      WHERE w.id = workflow_steps.workflow_id
        AND (
          w.tenant_id IS NULL
          OR w.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        )
    )
  );
DROP POLICY IF EXISTS workflow_steps_write ON workflow_steps;
CREATE POLICY workflow_steps_write ON workflow_steps
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM workflows w
      WHERE w.id = workflow_steps.workflow_id
        AND w.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM workflows w
      WHERE w.id = workflow_steps.workflow_id
        AND w.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    )
  );

-- 4. 刷新 app_rw 对全部表和序列的权限（含后续迁移新增表）
GRANT USAGE ON SCHEMA public TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw;
