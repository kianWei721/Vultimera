-- T17 多租户改造：补充租户查询索引，并对 workflow_runs / workflows / workflow_steps 启用强制 RLS 与 app_rw 完整授权。

CREATE INDEX IF NOT EXISTS workflows_tenant_id_status_idx ON workflows (tenant_id, status);
CREATE INDEX IF NOT EXISTS recharge_orders_tenant_id_created_at_idx ON recharge_orders (tenant_id, created_at DESC);

-- 1. workflow_runs：严格单租户隔离（未设 app.tenant_id → 0 行）
ALTER TABLE workflow_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON workflow_runs;
CREATE POLICY tenant_isolation ON workflow_runs
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- 2. workflows：系统工作流（tenant_id IS NULL）全租户只读可见；租户自定义工作流仅本租户可读写删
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

-- 4. 补全 app_rw 对全部现有及未来迁移表的最小必要权限（RLS 在表级强拦截）
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    GRANT USAGE ON SCHEMA public TO app_rw;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO app_rw;
  END IF;
END $$;
