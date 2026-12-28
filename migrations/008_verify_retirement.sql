-- LUQTECH Workspace Cleanup V1.1 - read-only, no writes or DDL.
-- Select the intended Luqtech database first. Run before and after migration 008.
-- Use SHOW TABLES instead of information_schema to avoid phpMyAdmin changing
-- its selected database while displaying multiple query results.
SELECT DATABASE() AS selected_database,
       (SELECT COUNT(*) FROM sidebar_menus
         WHERE menu_type='module' AND menu_scope='company'
           AND BINARY LEFT(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form='))=BINARY '/dashboard.html?page=forms&form='
           AND SUBSTRING(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) REGEXP '^[1-9][0-9]*$'
           AND SUBSTRING(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) NOT REGEXP '[^0-9]') AS remaining_form_menus,
       (SELECT COUNT(*) FROM luqtech_module_permissions
         WHERE BINARY module_key IN ('forms','procedure')) AS remaining_legacy_permissions,
       (SELECT COUNT(*) FROM sidebar_menus WHERE menu_type='folder') AS workspace_folder_count,
       (SELECT COUNT(*) FROM workspace_items) AS workspace_file_note_count,
       (SELECT COUNT(*) FROM users) AS user_count,
       (SELECT COUNT(*) FROM companies) AS company_count,
       (SELECT COUNT(*) FROM luqtech_company_billing) AS billing_row_count,
       (SELECT COUNT(*) FROM luqtech_billing_admins) AS billing_admin_count,
       (SELECT COUNT(*) FROM planning_tasks) AS planning_task_count;

-- Review the exact Forms menu targets; expected zero rows AFTER cleanup.
SELECT id, company_id, parent_id, menu_name, target_url FROM sidebar_menus
 WHERE menu_type='module' AND menu_scope='company'
 AND BINARY LEFT(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form='))=BINARY '/dashboard.html?page=forms&form='
 AND SUBSTRING(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) REGEXP '^[1-9][0-9]*$'
 AND SUBSTRING(target_url,CHAR_LENGTH('/dashboard.html?page=forms&form=')+1) NOT REGEXP '[^0-9]';

-- Check that these six names are absent AFTER cleanup:
-- luqtech_form_field_settings, form_record_values, form_records, form_fields,
-- forms, procedures. All other tables, including workspace_flowcharts (if
-- previously installed), must remain. Compare snapshots while no writes occur.
SHOW TABLES;
