-- One-time MySQL setup for DuoFrame. Run as an administrative user, e.g.:
--   mysql -u root -p < db/mysql-setup.sql
-- Tables are created automatically by Flyway when the backend starts
-- (backend/src/main/resources/db/migration). Change the password for anything beyond local use and pass it to the
-- backend with DB_PASSWORD.

CREATE DATABASE IF NOT EXISTS duoframe CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS 'duoframe'@'localhost' IDENTIFIED BY 'duoframe';
CREATE USER IF NOT EXISTS 'duoframe'@'%' IDENTIFIED BY 'duoframe';

GRANT ALL PRIVILEGES ON duoframe.* TO 'duoframe'@'localhost';
GRANT ALL PRIVILEGES ON duoframe.* TO 'duoframe'@'%';
FLUSH PRIVILEGES;
