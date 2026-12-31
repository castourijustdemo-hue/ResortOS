DO $$
DECLARE
  application_user TEXT := current_user;
BEGIN
  EXECUTE format('GRANT castouri_app TO %I', application_user);
END
$$;
