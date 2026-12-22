ALTER TABLE "payments" ADD COLUMN "in_till" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_in_till_cash" CHECK (not "payments"."in_till" or ("payments"."method" = 'cash' and "payments"."kind" not in ('collection', 'payroll', 'terminal_check')));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- «Сразу в кассе» решает роль в момент проводки, а не сегодняшняя: иначе
-- повышение продавца или снятие админа переписывало кассу за прошлые месяцы.
-- Признак ставит база: миграция идёт до смены версии, и старый код, ещё
-- принимающий деньги в эти минуты, поля не знает.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION payments_set_in_till() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.in_till := NEW.method = 'cash'
    AND NEW.kind NOT IN ('collection', 'payroll', 'terminal_check')
    AND EXISTS (
      SELECT 1 FROM user_roles r
      WHERE r.user_id = NEW.received_by AND r.role IN ('ceo', 'admin')
    );
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER payments_set_in_till
BEFORE INSERT ON "payments"
FOR EACH ROW EXECUTE FUNCTION payments_set_in_till();--> statement-breakpoint
-- Прежние проводки. Роль на их момент — по первому изменению этой роли в
-- журнале ПОСЛЕ проводки: сняли — значит, была; выдали — значит, не было.
-- Изменений после не было — роль та же, что сейчас.
UPDATE "payments" p SET in_till = true
WHERE p.method = 'cash'
  AND p.kind NOT IN ('collection', 'payroll', 'terminal_check')
  AND EXISTS (
    SELECT 1 FROM (VALUES ('ceo'), ('admin')) AS m(role)
    WHERE coalesce(
      (
        SELECT a.action = 'user.role_revoked'
        FROM "audit_log" a
        WHERE a.entity_type = 'user'
          AND a.entity_id = p.received_by
          AND a.action IN ('user.role_granted', 'user.role_revoked')
          AND a.details ->> 'role' = m.role
          AND a.created_at > p.received_at
        ORDER BY a.created_at, a.id
        LIMIT 1
      ),
      EXISTS (SELECT 1 FROM "user_roles" r WHERE r.user_id = p.received_by AND r.role::text = m.role)
    )
  );
