-- Check-in / OPass token, stored per registration (ZD-2026-01414).
--
-- Existing registrations keep the token they were issued, SHA-256(id + createdAt as JS toISOString()),
-- so QR codes and OPass tokens already handed out keep working. That value is only safe as long as
-- registration ids are not exposed to anyone but the registrant and admins.
-- New registrations get a random token that cannot be derived from anything else:
-- two v4 UUIDs (no pgcrypto needed, PostgreSQL 13+) give 64 hex characters with 244 random bits.
ALTER TABLE "registration" ADD COLUMN "checkInToken" TEXT;

-- "createdAt" is TIMESTAMP(3) holding UTC, so this matches Date.prototype.toISOString(), e.g. 2026-11-17T15:15:19.131Z
UPDATE "registration"
SET "checkInToken" = encode(sha256(convert_to("id" || to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'UTF8')), 'hex');

ALTER TABLE "registration" ALTER COLUMN "checkInToken" SET DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
ALTER TABLE "registration" ALTER COLUMN "checkInToken" SET NOT NULL;

CREATE UNIQUE INDEX "registration_checkInToken_key" ON "registration"("checkInToken");
