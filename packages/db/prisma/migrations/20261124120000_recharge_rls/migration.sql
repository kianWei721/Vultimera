-- 支付回调验证签名后还原订单租户，订单读写仍受数据库隔离。
ALTER TABLE recharge_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE recharge_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS recharge_orders_tenant_isolation ON recharge_orders;
CREATE POLICY recharge_orders_tenant_isolation ON recharge_orders
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
