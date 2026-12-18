-- 兑换码作废后保留原有效期、使用记录与已发放权益。
ALTER TABLE cdkeys ADD COLUMN revoked_at TIMESTAMP(3);

-- 同一用户只能兑换同一码一次，事件记录实际发放权益的租户。
CREATE TABLE cdkey_redemptions (
    id UUID PRIMARY KEY,
    cdkey_id UUID NOT NULL REFERENCES cdkeys(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX cdkey_redemptions_cdkey_id_user_id_key ON cdkey_redemptions (cdkey_id, user_id);
CREATE INDEX cdkey_redemptions_tenant_id_user_id_created_at_idx ON cdkey_redemptions (tenant_id, user_id, created_at);

-- 每项工作流权益绑定租户和用户，保留首次授予来源。
CREATE TABLE workflow_grants (
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE ON UPDATE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE ON UPDATE CASCADE,
    redemption_id UUID NOT NULL REFERENCES cdkey_redemptions(id) ON DELETE CASCADE ON UPDATE CASCADE,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, user_id, workflow_id)
);

ALTER TABLE cdkey_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cdkey_redemptions FORCE ROW LEVEL SECURITY;
CREATE POLICY cdkey_redemptions_tenant_isolation ON cdkey_redemptions
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE workflow_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_grants_tenant_isolation ON workflow_grants
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- 支持已部署库直接迁移，也支持先建表再统一授权的全新安装。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON cdkey_redemptions, workflow_grants TO app_rw;
    END IF;
END
$$;
