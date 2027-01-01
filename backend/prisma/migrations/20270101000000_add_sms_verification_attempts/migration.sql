-- One transaction: if it is interrupted, neither column stays behind and it can run again after `prisma migrate resolve --rolled-back`
BEGIN;

-- How many times a code has been tried. Codes sent before this migration start at 0.
ALTER TABLE "sms_verification" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

-- Whether the SMS provider accepted the code. One that could not be sent doesn't replace the previous code, but still
-- counts as sent for the daily limit. Codes from before this migration count as sent.
ALTER TABLE "sms_verification" ADD COLUMN "sent" BOOLEAN NOT NULL DEFAULT true;

COMMIT;
