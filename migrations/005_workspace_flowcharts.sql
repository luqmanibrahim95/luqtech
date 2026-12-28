-- Additive migration. Run against the intended LOCAL database first.
-- Ownership and access remain in sidebar_menus; no billing data is touched.
-- No FK here because the source archive does not contain the live schema or
-- sidebar_menus.id column type. The route transaction handles deletion.
CREATE TABLE IF NOT EXISTS workspace_flowcharts (
  menu_id BIGINT UNSIGNED NOT NULL,
  diagram_json JSON NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (menu_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
