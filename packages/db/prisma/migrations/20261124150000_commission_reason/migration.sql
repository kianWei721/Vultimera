-- T23 分销反作弊拦截原因留痕（self_purchase / same_device / same_payment）
ALTER TABLE commission_orders ADD COLUMN IF NOT EXISTS reason TEXT;
