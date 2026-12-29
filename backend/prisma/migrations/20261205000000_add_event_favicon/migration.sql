-- Event favicon: icon shown in the browser tab on the event pages. NULL = site default favicon.
ALTER TABLE "event" ADD COLUMN "favicon" TEXT;
