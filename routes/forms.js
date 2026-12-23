const express = require('express');
const router = express.Router();
const pool = require('../db/db');

// ===============================
// Create Form
// ===============================
router.post('/create', async (req, res) => {

    const user = req.user;

    const {
        form_code,
        form_name,
        linked_procedure_id
    } = req.body;

    if (!user || !user.company_id) {

        return res.status(401).json({
            success: false
        });

    }

    if(req.modulePermissions?.procedure==='none'&&linked_procedure_id)return res.status(403).json({success:false,message:'Procedure access required to link a procedure.'});
    if (!form_code || !form_name) {

        return res.status(400).json({
            success: false
        });

    }

    try {

        const [lastRow] = await pool.query(
            `SELECT MAX(display_order) as max_order
             FROM forms
             WHERE company_id = ?`,
            [user.company_id]
        );

        const nextOrder =
            (lastRow[0].max_order || 0) + 1;

        await pool.query(
            `INSERT INTO forms
            (
                company_id,
                form_code,
                form_name,
                linked_procedure_id,
                display_order,
                created_by
            )
            VALUES (?, ?, ?, ?, ?, ?)`,
            [
                user.company_id,
                form_code,
                form_name,
                linked_procedure_id || null,
                nextOrder,
                user.id
            ]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// List Forms
// ===============================
router.get('/list', async (req, res) => {

    const user = req.user;

    if (!user || !user.company_id) {

        return res.status(401).json({
            success: false
        });

    }

    try {

        const [rows] = await pool.query(
            `SELECT *
             FROM forms
             WHERE company_id = ?
             ORDER BY display_order ASC`,
            [user.company_id]
        );

        res.json({
            success: true,
            forms: rows
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Form Detail
// ===============================
router.get('/detail/:id', async (req, res) => {

    try {

        const [formRows] = await pool.query(
            `SELECT *
             FROM forms
             WHERE id = ? AND company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        if (formRows.length === 0) {

            return res.status(404).json({
                success: false
            });

        }

        const [fieldRows] = await pool.query(
            `SELECT *
             FROM form_fields
             WHERE form_id = ?
             ORDER BY field_order ASC, id ASC`,
            [req.params.id]
        );

        res.json({
            success: true,
            form: formRows[0],
            fields: fieldRows
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Add Field
// ===============================
router.post('/field/create', async (req, res) => {

    const {
        form_id,
        field_label,
        field_type
    } = req.body;

    try {

        const [lastRow] = await pool.query(
            `SELECT MAX(field_order) as max_order
             FROM form_fields
             WHERE form_id = ?`,
            [form_id]
        );

        const nextOrder =
            (lastRow[0].max_order || 0) + 1;

        await pool.query(
            `INSERT INTO form_fields
            (
                form_id,
                field_label,
                field_type,
                field_order
            )
            VALUES (?, ?, ?, ?)`,
            [
                form_id,
                field_label,
                field_type,
                nextOrder
            ]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Submit Form
// ===============================
router.post('/submit', async (req, res) => {

    const user = req.user;

    const {
        form_id,
        values
    } = req.body;

    if (!user) {

        return res.status(401).json({
            success: false
        });

    }

    try {

        // Create Record

        const [recordResult] =
            await pool.query(
                `INSERT INTO form_records
                (
                    form_id,
                    submitted_by
                )
                VALUES (?, ?)`,
                [
                    form_id,
                    user.id
                ]
            );

        const recordId =
            recordResult.insertId;

        // Save All Field Values

        for (const item of values) {

            await pool.query(
                `INSERT INTO form_record_values
                (
                    record_id,
                    field_id,
                    field_value
                )
                VALUES (?, ?, ?)`,
                [
                    recordId,
                    item.field_id,
                    item.value
                ]
            );

        }

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Form Records
// ===============================
router.get('/records/:formId', async (req, res) => {

    try {

        const [records] = await pool.query(
            `SELECT *
             FROM form_records fr
             WHERE fr.form_id = ? AND EXISTS (SELECT 1 FROM forms f WHERE f.id=fr.form_id AND f.company_id=?)
             ORDER BY submitted_at DESC`,
            [req.params.formId, req.user.company_id]
        );

        res.json({
            success: true,
            records
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Record Detail
// ===============================
router.get('/record/:id', async (req, res) => {

    try {

        const [values] = await pool.query(
            `SELECT
                rv.field_value,
                ff.field_label
             FROM form_record_values rv
             JOIN form_fields ff
                ON rv.field_id = ff.id
             JOIN form_records fr ON fr.id=rv.record_id AND ff.form_id=fr.form_id
             JOIN forms f ON f.id=fr.form_id AND f.company_id=?
             WHERE rv.record_id = ?`,
            [req.user?.company_id, req.params.id]
        );

        res.json({
            success: true,
            values
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Delete Field
// ===============================
router.delete('/field/delete/:id', async (req, res) => {

    try {

        await pool.query(
            `DELETE ff FROM form_fields ff JOIN forms f ON f.id=ff.form_id
             WHERE ff.id = ? AND f.company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Delete Form
// ===============================
router.delete('/delete/:id', async (req, res) => {

    try {

        await pool.query(
            `DELETE ff FROM form_fields ff JOIN forms f ON f.id=ff.form_id
             WHERE ff.form_id = ? AND f.company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        await pool.query(
            `DELETE FROM forms
             WHERE id = ? AND company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Update Form
// ===============================
router.put('/update/:id', async (req, res) => {

    const {
        form_code,
        form_name,
        linked_procedure_id
    } = req.body;

    const changeLink=Object.hasOwn(req.body,'linked_procedure_id');
    if(changeLink&&req.modulePermissions?.procedure==='none')return res.status(403).json({success:false,message:'Procedure access required to change a linked procedure.'});
    try {

        await pool.query(
            `UPDATE forms
             SET form_code = ?,
                 form_name = ?,
                 linked_procedure_id = IF(?, ?, linked_procedure_id)
             WHERE id = ? AND company_id = ?`,
            [
                form_code,
                form_name,
                changeLink?1:0,
                linked_procedure_id || null,
                req.params.id, req.user.company_id
            ]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Update Field
// ===============================
router.put('/field/update/:id', async (req, res) => {

    const {
        field_label
    } = req.body;

    try {

        await pool.query(
            `UPDATE form_fields ff JOIN forms f ON f.id=ff.form_id
             SET ff.field_label = ?
             WHERE ff.id = ? AND f.company_id = ?`,
            [
                field_label,
                req.params.id, req.user.company_id
            ]
        );

        res.json({
            success: true
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

module.exports = router;