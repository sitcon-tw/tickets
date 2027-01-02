-- Referral codes belong to a user instead of a registration, so they survive cancelling and deleting a registration.
-- Only adds or loosens: every existing code, usage and registration is kept. A backend from before this migration
-- can still run on the result (see the notes on "referral" in schema.prisma).

-- The old backend is still serving while this runs, and every part of it locks these tables in another order: a
-- registration being submitted locks "registration" before "referral", the ranking the other way around. Waiting for the
-- locks one after another therefore ends in a deadlock, and when PostgreSQL cancels this side, the new backend does not
-- start. So take all of them at once or none: give up after 200 ms, which is long before deadlocks are detected (1 s),
-- let the others finish, and try again. A backup that is running holds its locks until it is done, hence the many
-- attempts: they take about a minute.
DO $$
DECLARE
    previous_timeout text := current_setting('lock_timeout');
BEGIN
    FOR attempt IN 1..150 LOOP
        BEGIN
            SET LOCAL lock_timeout = '200ms';
            LOCK TABLE "registration", "event", "referral" IN ACCESS EXCLUSIVE MODE;
            LOCK TABLE "user" IN SHARE ROW EXCLUSIVE MODE;
            PERFORM set_config('lock_timeout', previous_timeout, true);
            RETURN;
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            -- Leaving the inner block released the locks it did get
            PERFORM pg_sleep(0.1 + random() * 0.1);
        END;
    END LOOP;
    RAISE EXCEPTION 'The registration tables are in use (by a backup?). Nothing was changed.';
END $$;

-- AlterTable
ALTER TABLE "event" ADD COLUMN     "preRegistrationStart" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "referral" ADD COLUMN     "primaryKey" TEXT,
ADD COLUMN     "userId" TEXT,
ALTER COLUMN "registrationId" DROP NOT NULL;

-- Every code belongs to the person whose registration it was created for
UPDATE "referral" SET "userId" = "registration"."userId"
FROM "registration"
WHERE "registration"."id" = "referral"."registrationId";

-- Someone who cancelled and registered again has one code per registration. All of them keep working, but only one is
-- shown from now on: the one of their current ticket, otherwise the newest. Same order as `preferredFirst` in
-- backend/utils/referral.ts (COLLATE "C" compares ids the way JavaScript does).
UPDATE "referral" SET "primaryKey" = "referral"."eventId" || ':' || "referral"."userId"
FROM (
    SELECT DISTINCT ON (r."eventId", r."userId") r."id"
    FROM "referral" r
    JOIN "registration" ON "registration"."id" = r."registrationId"
    WHERE r."isActive"
    ORDER BY r."eventId", r."userId", ("registration"."status" = 'confirmed') DESC, r."createdAt" DESC, r."id" COLLATE "C" DESC
) AS chosen
WHERE "referral"."id" = chosen."id";

-- CreateTable
CREATE TABLE "referral_source" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "referralId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_source_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "referral_source_referralId_idx" ON "referral_source"("referralId");

-- CreateIndex
CREATE UNIQUE INDEX "referral_source_userId_eventId_key" ON "referral_source"("userId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "referral_primaryKey_key" ON "referral"("primaryKey");

-- CreateIndex
CREATE INDEX "referral_eventId_userId_idx" ON "referral"("eventId", "userId");

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Deleting a registration used to delete its code; now the code only loses the link
ALTER TABLE "referral" DROP CONSTRAINT "referral_registrationId_fkey";
ALTER TABLE "referral" ADD CONSTRAINT "referral_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "registration"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_source" ADD CONSTRAINT "referral_source_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_source" ADD CONSTRAINT "referral_source_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_source" ADD CONSTRAINT "referral_source_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "referral"("id") ON DELETE CASCADE ON UPDATE CASCADE;
