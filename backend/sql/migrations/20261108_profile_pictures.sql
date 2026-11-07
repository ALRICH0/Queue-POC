ALTER TABLE students
  ADD COLUMN profile_photo MEDIUMBLOB NULL,
  ADD COLUMN profile_photo_mime VARCHAR(32) NULL;

ALTER TABLE staff
  ADD COLUMN profile_photo MEDIUMBLOB NULL,
  ADD COLUMN profile_photo_mime VARCHAR(32) NULL;