
const express = require('express');
const router = express.Router();
const pool = require('../db/db');

// =====================================
// Helper: Dapatkan pengguna daripada DB
// =====================================
async function getCurrentUser(req) {

    if (!req.user || !req.user.id) {
        return null;
    }

    const [rows] = await pool.query(
        `SELECT id, company_id, is_admin, status
         FROM users
         WHERE id = ?`,
        [req.user.id]
    );

    if (!rows.length || rows[0].status !== 'active') {
        return null;
    }

    return rows[0];
}

// =====================================
// Helper: Semak Admin
// =====================================
function isAdmin(user) {
    return user &&
        (user.is_admin === 1 || user.is_admin === '1');
}

// =====================================
// GET: Ambil Company + Personal Menu
// =====================================
router.get('/', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const [menus] = await pool.query(
            `SELECT *
             FROM sidebar_menus
             WHERE is_active = 1
             AND (
                (menu_scope = 'company' AND company_id = ?)
                OR
                (menu_scope = 'personal' AND user_id = ?)
             )
             ORDER BY menu_scope, sort_order, id`,
            [user.company_id, user.id]
        );

        res.json({
            success: true,
            menus
        });

    } catch (err) {

        console.error('Sidebar GET Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal mengambil menu.'
        });

    }

});

// =====================================
// POST: Tambah Menu
// =====================================
router.post('/add', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const {
            menu_scope,
            menu_name,
            menu_icon,
            menu_type,
            target_url,
            parent_id
        } = req.body;

        if (
            !['company', 'personal'].includes(menu_scope) ||
            !menu_name ||
            !menu_name.trim() ||
            menu_name.trim().length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Maklumat menu tidak sah.'
            });
        }

        if (menu_scope === 'company') {

            if (!isAdmin(user) || !user.company_id) {
                return res.status(403).json({
                    success: false,
                    message: 'Hanya admin boleh tambah Company Menu.'
                });
            }

        }

        const finalType = menu_type || 'module';
        const parentId = parent_id ? Number(parent_id) : null;

        if (!['module', 'link', 'folder'].includes(finalType)) {
            return res.status(400).json({
                success: false,
                message: 'Jenis menu tidak sah.'
            });
        }

        if (parentId !== null) {
            if (!Number.isSafeInteger(parentId) || parentId <= 0) {
                return res.status(400).json({ success: false, message: 'Folder induk tidak sah.' });
            }
            const [parentRows] = await pool.query(
                `SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND menu_scope = ? AND is_active = 1`,
                [parentId, menu_scope]
            );
            if (!parentRows.length || !canManageMenu(user, parentRows[0]) && menu_scope === 'personal') {
                return res.status(400).json({ success: false, message: 'Folder induk tidak dijumpai.' });
            }
            const parent = parentRows[0];
            if ((menu_scope === 'company' && Number(parent.company_id) !== Number(user.company_id)) ||
                (menu_scope === 'personal' && Number(parent.user_id) !== Number(user.id))) {
                return res.status(403).json({ success: false, message: 'Folder induk bukan milik menu ini.' });
            }
        }

        const finalUrl = target_url || null;
        if (finalType === 'link' && !finalUrl) {
            return res.status(400).json({ success: false, message: 'Sila masukkan URL untuk menu Link.' });
        }
        if (finalType === 'folder' && finalUrl) {
            return res.status(400).json({ success: false, message: 'Folder tidak memerlukan URL.' });
        }

        if (finalUrl &&
            !finalUrl.startsWith('/') &&
            !/^https?:\/\//i.test(finalUrl)) {
            return res.status(400).json({
                success: false,
                message: 'URL tidak sah.'
            });
        }

        const [orderRows] = await pool.query(
            `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
             FROM sidebar_menus
             WHERE menu_scope = ?
             AND (
                (? = 'company' AND company_id = ?)
                OR
                (? = 'personal' AND user_id = ?)
             )`,
            [
                menu_scope,
                menu_scope, user.company_id,
                menu_scope, user.id
            ]
        );

        await pool.query(
            `INSERT INTO sidebar_menus
            (
                company_id,
                user_id,
                parent_id,
                menu_scope,
                menu_name,
                menu_icon,
                menu_type,
                target_url,
                sort_order
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                menu_scope === 'company' ? user.company_id : null,
                menu_scope === 'personal' ? user.id : null,
                parentId,
                menu_scope,
                menu_name.trim(),
                menu_icon || 'folder',
                finalType,
                finalUrl,
                orderRows[0].next_order
            ]
        );

        res.json({
            success: true,
            message: 'Menu berjaya ditambah.'
        });

    } catch (err) {

        console.error('Sidebar ADD Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal menambah menu.'
        });

    }

});


// =====================================
// Helper: Semak pemilikan menu
// =====================================
function canManageMenu(user, menu) {

    if (menu.menu_scope === 'company') {
        return isAdmin(user) &&
            user.company_id !== null &&
            Number(user.company_id) === Number(menu.company_id);
    }

    if (menu.menu_scope === 'personal') {
        return Number(menu.user_id) === Number(user.id);
    }

    return false;
}

// =====================================
// Helper: Validate URL
// =====================================
function isValidMenuUrl(url) {

    if (!url) return true;

    if (typeof url !== 'string' || url.length > 500) {
        return false;
    }

    return url.startsWith('/') ||
        /^https?:\/\//i.test(url);
}

// =====================================
// PUT: Update Menu
// =====================================
router.put('/update/:id', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const menuId = Number(req.params.id);

        if (!Number.isSafeInteger(menuId) || menuId <= 0) {
            return res.status(400).json({
                success: false,
                message: 'ID menu tidak sah.'
            });
        }

        const [rows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Menu tidak dijumpai.'
            });
        }

        const menu = rows[0];

        if (!canManageMenu(user, menu)) {
            return res.status(403).json({
                success: false,
                message: 'Tiada kebenaran mengubah menu ini.'
            });
        }

        const {
            menu_name,
            menu_icon,
            menu_type,
            target_url
        } = req.body;

        if (
            typeof menu_name !== 'string' ||
            !menu_name.trim() ||
            menu_name.trim().length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Nama menu tidak sah.'
            });
        }

        const finalType = menu_type || menu.menu_type;
        const finalIcon = menu_icon || menu.menu_icon;
        const finalUrl = target_url === undefined
            ? menu.target_url
            : (target_url || null);

        if (!['module', 'link', 'folder'].includes(finalType)) {
            return res.status(400).json({
                success: false,
                message: 'Jenis menu tidak sah.'
            });
        }

        if (
            typeof finalIcon !== 'string' ||
            finalIcon.length > 80 ||
            !isValidMenuUrl(finalUrl)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Icon atau URL tidak sah.'
            });
        }

        await pool.query(
            `UPDATE sidebar_menus
             SET menu_name = ?,
                 menu_icon = ?,
                 menu_type = ?,
                 target_url = ?
             WHERE id = ?`,
            [
                menu_name.trim(),
                finalIcon,
                finalType,
                finalUrl,
                menuId
            ]
        );

        res.json({
            success: true,
            message: 'Menu berjaya dikemaskini.'
        });

    } catch (err) {

        console.error('Sidebar UPDATE Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal mengemaskini menu.'
        });

    }

});

// =====================================
// DELETE: Delete Menu
// =====================================
router.delete('/delete/:id', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const menuId = Number(req.params.id);

        if (!Number.isSafeInteger(menuId) || menuId <= 0) {
            return res.status(400).json({
                success: false,
                message: 'ID menu tidak sah.'
            });
        }

        const [rows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Menu tidak dijumpai.'
            });
        }

        if (!canManageMenu(user, rows[0])) {
            return res.status(403).json({
                success: false,
                message: 'Tiada kebenaran memadam menu ini.'
            });
        }

        if (rows[0].menu_type === 'folder') {
            const [children] = await pool.query(
                `SELECT id FROM sidebar_menus WHERE parent_id = ? LIMIT 1`,
                [menuId]
            );
            if (children.length) {
                return res.status(409).json({ success: false, message: 'Folder ini masih mempunyai submenu. Padam atau pindahkan submenu dahulu.' });
            }
        }

        const [items] = await pool.query(
            `SELECT id FROM workspace_items WHERE menu_id = ? LIMIT 1`,
            [menuId]
        );

        if (items.length) {
            return res.status(409).json({
                success: false,
                message: 'Folder ini masih mempunyai fail atau nota. Padam atau pindahkan item dahulu.'
            });
        }

        await pool.query(
            `DELETE FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        res.json({
            success: true,
            message: 'Menu berjaya dipadam.'
        });

    } catch (err) {

        console.error('Sidebar DELETE Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal memadam menu.'
        });

    }

});


// =====================================
// PUT: Move Folder (Drag & Drop)
// =====================================
router.put('/move/:id', async (req, res) => {
    try {
        const user = await getCurrentUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });

        const menuId = Number(req.params.id);
        const rawParentId = req.body.parent_id;
        const parentId = rawParentId === null || rawParentId === '' || rawParentId === undefined
            ? null : Number(rawParentId);

        if (!Number.isSafeInteger(menuId) || menuId <= 0 ||
            (parentId !== null && (!Number.isSafeInteger(parentId) || parentId <= 0))) {
            return res.status(400).json({ success: false, message: 'Folder destinasi tidak sah.' });
        }

        const [sourceRows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ? AND is_active = 1`, [menuId]
        );
        if (!sourceRows.length) return res.status(404).json({ success: false, message: 'Folder asal tidak dijumpai.' });
        const source = sourceRows[0];
        if (source.menu_type !== 'folder') {
            return res.status(400).json({ success: false, message: 'Hanya folder boleh dipindahkan melalui fungsi ini.' });
        }
        if (!canManageMenu(user, source)) {
            return res.status(403).json({ success: false, message: 'Tiada kebenaran memindahkan folder ini.' });
        }

        let destination = null;
        if (parentId !== null) {
            if (parentId === menuId) {
                return res.status(400).json({ success: false, message: 'Folder tidak boleh dipindahkan ke dalam dirinya sendiri.' });
            }
            const [destinationRows] = await pool.query(
                `SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND is_active = 1`, [parentId]
            );
            if (!destinationRows.length) return res.status(404).json({ success: false, message: 'Folder destinasi tidak dijumpai.' });
            destination = destinationRows[0];
            if (!canManageMenu(user, destination) ||
                destination.menu_scope !== source.menu_scope ||
                (source.menu_scope === 'company' && Number(destination.company_id) !== Number(source.company_id)) ||
                (source.menu_scope === 'personal' && Number(destination.user_id) !== Number(source.user_id))) {
                return res.status(403).json({ success: false, message: 'Folder destinasi bukan dalam ruang kerja yang sama atau tiada kebenaran.' });
            }

            // Walk up the destination ancestry to prevent circular folder structures.
            let ancestorId = parentId;
            const visited = new Set();
            while (ancestorId !== null) {
                if (ancestorId === menuId) {
                    return res.status(400).json({ success: false, message: 'Folder tidak boleh dipindahkan ke dalam subfoldernya sendiri.' });
                }
                if (visited.has(ancestorId)) {
                    return res.status(409).json({ success: false, message: 'Struktur folder sedia ada tidak sah.' });
                }
                visited.add(ancestorId);
                const [ancestorRows] = await pool.query(
                    `SELECT parent_id FROM sidebar_menus WHERE id = ? AND is_active = 1`, [ancestorId]
                );
                if (!ancestorRows.length) break;
                ancestorId = ancestorRows[0].parent_id === null ? null : Number(ancestorRows[0].parent_id);
            }
        }

        const ownerColumn = source.menu_scope === 'company' ? 'company_id' : 'user_id';
        const ownerId = source.menu_scope === 'company' ? source.company_id : source.user_id;
        const [orderRows] = await pool.query(
            `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
             FROM sidebar_menus WHERE menu_scope = ? AND parent_id <=> ? AND ${ownerColumn} = ?`,
            [source.menu_scope, parentId, ownerId]
        );
        await pool.query(
            `UPDATE sidebar_menus SET parent_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [parentId, orderRows[0].next_order, menuId]
        );

        return res.json({ success: true, message: 'Folder berjaya dipindahkan.' });
    } catch (err) {
        console.error('Sidebar MOVE Error:', err);
        return res.status(500).json({ success: false, message: 'Gagal memindahkan folder.' });
    }
});

// =====================================
// PUT: Reorder Menu
// =====================================
router.put('/reorder', async (req, res) => {

    let connection;

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const { menu_scope, menu_ids } = req.body;

        if (
            !['company', 'personal'].includes(menu_scope) ||
            !Array.isArray(menu_ids) ||
            menu_ids.length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Maklumat susunan tidak sah.'
            });
        }

        if (
            menu_ids.some(id =>
                !Number.isSafeInteger(Number(id)) ||
                Number(id) <= 0
            ) ||
            new Set(menu_ids.map(Number)).size !== menu_ids.length
        ) {
            return res.status(400).json({
                success: false,
                message: 'Senarai ID menu tidak sah.'
            });
        }

        if (menu_scope === 'company') {

            if (!isAdmin(user) || !user.company_id) {
                return res.status(403).json({
                    success: false,
                    message: 'Akses admin diperlukan.'
                });
            }

        }

        connection = await pool.getConnection();

        await connection.beginTransaction();

        const ownerColumn = menu_scope === 'company'
            ? 'company_id'
            : 'user_id';

        const ownerId = menu_scope === 'company'
            ? user.company_id
            : user.id;

        for (let i = 0; i < menu_ids.length; i++) {

            const [result] = await connection.query(
                `UPDATE sidebar_menus
                 SET sort_order = ?
                 WHERE id = ?
                 AND menu_scope = ?
                 AND ${ownerColumn} = ?`,
                [
                    i + 1,
                    Number(menu_ids[i]),
                    menu_scope,
                    ownerId
                ]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Menu tidak dijumpai atau bukan milik pengguna.'
                );
            }

        }

        await connection.commit();

        res.json({
            success: true,
            message: 'Susunan menu berjaya dikemaskini.'
        });

    } catch (err) {

        if (connection) {
            await connection.rollback();
        }

        console.error('Sidebar REORDER Error:', err);

        res.status(
            err.message.includes('Menu tidak dijumpai') ? 403 : 500
        ).json({
            success: false,
            message: 'Gagal mengubah susunan menu.'
        });

    } finally {

        if (connection) {
            connection.release();
        }

    }

});

module.exports = router;
