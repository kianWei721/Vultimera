-- 微信通知验签后凭唯一单号定位租户。订单写入仍由 app_rw 在租户上下文中完成。
DO $migration$
DECLARE
  inherited_lookup boolean;
  can_set_lookup boolean;
  can_create_in_schema boolean;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'moto_wechat_order_lookup') THEN
    CREATE ROLE moto_wechat_order_lookup NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;

  -- PostgreSQL 16 的非超级迁移角色需要临时继承函数属主权限并能切换到该角色。
  inherited_lookup := pg_catalog.pg_has_role(current_user, 'moto_wechat_order_lookup', 'USAGE');
  can_set_lookup := pg_catalog.pg_has_role(current_user, 'moto_wechat_order_lookup', 'SET');
  IF NOT (inherited_lookup AND can_set_lookup) THEN
    EXECUTE format('GRANT moto_wechat_order_lookup TO %I WITH INHERIT TRUE, SET TRUE', current_user);
  END IF;
  can_create_in_schema := pg_catalog.has_schema_privilege('moto_wechat_order_lookup', 'public', 'CREATE');
  IF NOT can_create_in_schema THEN
    GRANT CREATE ON SCHEMA public TO moto_wechat_order_lookup;
  END IF;

  GRANT USAGE ON SCHEMA public TO moto_wechat_order_lookup;
  GRANT SELECT (tenant_id, out_trade_no, provider) ON TABLE public.recharge_orders TO moto_wechat_order_lookup;

  DROP POLICY IF EXISTS wechat_order_lookup ON public.recharge_orders;
  CREATE POLICY wechat_order_lookup ON public.recharge_orders
    FOR SELECT TO moto_wechat_order_lookup
    USING (provider = 'wechat');

  CREATE OR REPLACE FUNCTION public.wechat_recharge_tenant(order_no text)
    RETURNS uuid
    LANGUAGE sql STABLE STRICT SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
    AS $lookup$
      SELECT recharge.tenant_id
      FROM public.recharge_orders AS recharge
      WHERE order_no ~ '^[0-9a-f]{32}$'
        AND recharge.out_trade_no = order_no
        AND recharge.provider = 'wechat'
    $lookup$;

  REVOKE ALL ON FUNCTION public.wechat_recharge_tenant(text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.wechat_recharge_tenant(text) TO app_rw;
  ALTER FUNCTION public.wechat_recharge_tenant(text) OWNER TO moto_wechat_order_lookup;

  IF NOT can_create_in_schema THEN
    REVOKE CREATE ON SCHEMA public FROM moto_wechat_order_lookup;
  END IF;
  IF NOT inherited_lookup THEN
    EXECUTE format('REVOKE INHERIT OPTION FOR moto_wechat_order_lookup FROM %I', current_user);
  END IF;
  IF NOT can_set_lookup THEN
    EXECUTE format('REVOKE SET OPTION FOR moto_wechat_order_lookup FROM %I', current_user);
  END IF;
END
$migration$;
