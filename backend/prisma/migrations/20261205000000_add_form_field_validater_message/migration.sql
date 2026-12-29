-- Localized message shown when a field's validater (regex) does not match.
ALTER TABLE "event_form_fields" ADD COLUMN "validaterMessage" JSONB;
