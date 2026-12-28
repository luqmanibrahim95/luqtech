-- LUQTECH Workspace Cleanup V1.0
-- DESTRUCTIVE: permanently removes Forms and legacy Prosedur for ALL companies
-- in the selected Luqtech database. Back up the database AND uploaded files first.
-- Do not execute until the cleanup application is running and all old writers
-- have stopped. Select the correct database in phpMyAdmin / Railway first.
-- Repeat-safe. No foreign key checks are disabled. No Workspace file/folder
-- table or billing/Stripe/Planning/User/Company table is dropped or modified.
-- Historical audit rows and physical procedure PDF files are intentionally kept.

DROP PROCEDURE IF EXISTS luqtech_retire_legacy_modules_008;
DELIMITER $$
CREATE PROCEDURE luqtech_retire_legacy_modules_008()
SQL SECURITY INVOKER
BEGIN
    DECLARE target_count BIGINT DEFAULT 0;
    DECLARE removed_menus BIGINT DEFAULT 0;
    DECLARE removed_grants BIGINT DEFAULT 0;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        DROP TEMPORARY TABLE IF EXISTS luqtech_retire_targets_008;
        RESIGNAL;
    END;

    -- Fail closed if this is not a recognisable Luqtech schema.
    IF DATABASE() IS NULL OR (
        SELECT COUNT(*) FROM information_schema.TABLES
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'
          AND TABLE_NAME IN ('users','companies','sidebar_menus','workspace_items','luqtech_module_permissions')
    ) <> 5 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Select the intended Luqtech database before running cleanup.';
    END IF;

    -- Guard against schema changes / references from retained tables (including
    -- cross-schema references). Even cascading FKs must not affect client data.
    IF EXISTS (
        SELECT 1 FROM information_schema.KEY_COLUMN_USAGE k
        WHERE k.REFERENCED_TABLE_SCHEMA=DATABASE()
          AND k.REFERENCED_TABLE_NAME IN ('luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures')
          AND (k.TABLE_SCHEMA<>DATABASE() OR k.TABLE_NAME NOT IN
             ('luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures'))
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='A retained table references a retired table. Stop and inspect foreign keys.';
    END IF;
    -- Confirm FK dependency direction matches the child-to-parent drop order.
    IF EXISTS (
        SELECT 1 FROM information_schema.KEY_COLUMN_USAGE k
        WHERE k.TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_SCHEMA=DATABASE()
          AND k.TABLE_NAME IN ('luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures')
          AND k.REFERENCED_TABLE_NAME IN ('luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures')
          AND k.TABLE_NAME<>k.REFERENCED_TABLE_NAME
          AND FIELD(k.TABLE_NAME,'luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures')
              >= FIELD(k.REFERENCED_TABLE_NAME,'luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures')
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unexpected legacy foreign key order. Stop and inspect schema.';
    END IF;

    DROP TEMPORARY TABLE IF EXISTS luqtech_retire_targets_008;
    CREATE TEMPORARY TABLE luqtech_retire_targets_008 (id BIGINT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=InnoDB;
    -- Exact migration-007 module URL only. Never match folders or uploaded filenames.
    INSERT INTO luqtech_retire_targets_008(id)
    SELECT m.id FROM sidebar_menus m
    WHERE m.menu_type='module' AND m.menu_scope='company'
      AND BINARY LEFT(m.target_url,CHAR_LENGTH('/dashboard.html?page=forms&form='))=BINARY '/dashboard.html?page=forms&form='
      AND SUBSTRING(m.target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) REGEXP '^[1-9][0-9]*$'
      AND SUBSTRING(m.target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) NOT REGEXP '[^0-9]';

    SELECT COUNT(*) INTO target_count FROM luqtech_retire_targets_008;
    -- Separate statements: MySQL cannot reopen the same TEMPORARY table twice
    -- in one statement.
    IF EXISTS (SELECT 1 FROM sidebar_menus child JOIN luqtech_retire_targets_008 t ON child.parent_id=t.id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='A legacy Form menu has Workspace children. Nothing deleted; inspect first.';
    END IF;
    IF EXISTS (SELECT 1 FROM workspace_items wi JOIN luqtech_retire_targets_008 t ON wi.menu_id=t.id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='A legacy Form menu has Workspace files or notes. Nothing deleted; inspect first.';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='workspace_flowcharts') THEN
        IF EXISTS (SELECT 1 FROM workspace_flowcharts fc JOIN luqtech_retire_targets_008 t ON fc.menu_id=t.id) THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='A legacy Form menu has a Flowchart reference. Nothing deleted; inspect first.';
        END IF;
    END IF;
    -- Detect unrecognised dependencies / delete triggers instead of risking
    -- cascades or side effects on client data.
    IF EXISTS (
        SELECT 1 FROM information_schema.KEY_COLUMN_USAGE k
        WHERE k.REFERENCED_TABLE_SCHEMA=DATABASE()
          AND (
            (k.REFERENCED_TABLE_NAME='sidebar_menus' AND
              (k.TABLE_SCHEMA<>DATABASE() OR k.REFERENCED_COLUMN_NAME<>'id' OR NOT (
                (k.TABLE_NAME='sidebar_menus' AND k.COLUMN_NAME='parent_id') OR
                (k.TABLE_NAME='workspace_items' AND k.COLUMN_NAME='menu_id') OR
                (k.TABLE_NAME='workspace_flowcharts' AND k.COLUMN_NAME='menu_id')
              )))
            OR k.REFERENCED_TABLE_NAME='luqtech_module_permissions'
          )
    ) OR EXISTS (
        SELECT 1 FROM information_schema.TRIGGERS
        WHERE EVENT_OBJECT_SCHEMA=DATABASE() AND EVENT_MANIPULATION='DELETE'
          AND EVENT_OBJECT_TABLE IN ('sidebar_menus','luqtech_module_permissions')
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Unexpected Workspace/access dependencies or triggers. Stop and inspect schema.';
    END IF;

    START TRANSACTION;
    DELETE m FROM sidebar_menus m
      JOIN luqtech_retire_targets_008 t ON t.id=m.id
      LEFT JOIN sidebar_menus child ON child.parent_id=m.id
      LEFT JOIN workspace_items wi ON wi.menu_id=m.id
      WHERE child.id IS NULL AND wi.id IS NULL;
    SET removed_menus=ROW_COUNT();
    IF removed_menus<>target_count THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='A targeted menu changed during cleanup. Transaction rolled back; stop old writers.';
    END IF;
    DELETE FROM luqtech_module_permissions WHERE BINARY module_key IN ('forms','procedure');
    SET removed_grants=ROW_COUNT();
    COMMIT;
    DROP TEMPORARY TABLE luqtech_retire_targets_008;

    -- DDL auto-commits in MySQL / MariaDB. Backup is required.
    DROP TABLE IF EXISTS luqtech_form_field_settings;
    DROP TABLE IF EXISTS form_record_values;
    DROP TABLE IF EXISTS form_records;
    DROP TABLE IF EXISTS form_fields;
    DROP TABLE IF EXISTS forms;
    DROP TABLE IF EXISTS procedures;
    SELECT DATABASE() AS cleaned_database, removed_menus AS removed_form_menus,
           removed_grants AS removed_legacy_module_permissions,
           'Forms and legacy Prosedur retired' AS result;
END$$
DELIMITER ;
CALL luqtech_retire_legacy_modules_008();
DROP PROCEDURE IF EXISTS luqtech_retire_legacy_modules_008;
