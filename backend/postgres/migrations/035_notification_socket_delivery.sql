CREATE OR REPLACE FUNCTION notify_eventhub_notification_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    PERFORM pg_notify(
      'eventhub_notification',
      json_build_object('userId', NEW.user_id::text, 'notificationId', NEW.id::text)::text
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_socket_delivery ON notifications;
CREATE TRIGGER notifications_socket_delivery
AFTER INSERT ON notifications
FOR EACH ROW
EXECUTE FUNCTION notify_eventhub_notification_insert();
