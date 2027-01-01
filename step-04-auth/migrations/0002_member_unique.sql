-- One row per person per company. Better Auth checks this in code; the database now enforces it too,
-- because the server reads a person's role from the member table on every request and a second
-- row (say admin and member) would make "the role" ambiguous.
create unique index "member_organizationId_userId_uidx" on "member" ("organizationId", "userId");
