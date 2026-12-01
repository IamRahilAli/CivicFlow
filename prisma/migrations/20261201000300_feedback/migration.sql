ALTER TABLE "Token" ADD COLUMN "satisfactionRating" INTEGER, ADD COLUMN "ratedAt" TIMESTAMP(3);
ALTER TABLE "Token" ADD CONSTRAINT "Token_satisfactionRating_check" CHECK ("satisfactionRating" BETWEEN 1 AND 5);
