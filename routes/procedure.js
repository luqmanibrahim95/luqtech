const express = require('express');

const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const defaultPool = require('../db/db');

function createProcedureRouter({pool=defaultPool,uploadFolder=path.join(__dirname,'../storage/procedures')}={}) {
const router = express.Router();

if (!fs.existsSync(uploadFolder)) {
    fs.mkdirSync(uploadFolder, { recursive: true });
}

const storage = multer.diskStorage({

    destination(req, file, cb) {
        cb(null, uploadFolder);
    },

    filename(req, file, cb) {

        cb(null, crypto.randomUUID() + ".pdf");
    }

});

const upload = multer({

    storage,
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },

    fileFilter(req, file, cb) {

        if (file.mimetype !== "application/pdf") {

            return cb(new Error("PDF sahaja dibenarkan."));

        }

        cb(null, true);

    }

});

// ===============================
// Tambah Procedure
// ===============================
router.post('/create', async (req, res) => {

    const user = req.user || null;

    const {
        procedure_name,
        procedure_code
    } = req.body;

    if (!user || !user.company_id) {
        return res.status(401).json({
            success: false,
            message: 'User tidak sah'
        });
    }

    if (!procedure_name || !procedure_code) {
        return res.status(400).json({
            success: false,
            message: 'Maklumat tidak lengkap'
        });
    }

    try {

        // Cari susunan terakhir

    const [lastRow] = await pool.query(
        `SELECT MAX(display_order) as max_order
        FROM procedures
        WHERE company_id = ?`,
        [user.company_id]
    );

    const nextOrder =
        (lastRow[0].max_order || 0) + 1;

    await pool.query(
        `INSERT INTO procedures
        (
            company_id,
            procedure_code,
            procedure_name,
            created_by,
            display_order
        )
        VALUES (?, ?, ?, ?, ?)`,
        [
            user.company_id,
            procedure_code,
            procedure_name,
            user.id,
            nextOrder
        ]
    );

        res.json({
            success: true
        });

    } catch (err) {

        console.error('Error create procedure:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal simpan prosedur'
        });
    }

});

// ===============================
// Senarai Procedure
// ===============================
router.get('/list', async (req, res) => {

    const user = req.user || null;

    if (!user || !user.company_id) {
        return res.status(401).json({
            success: false
        });
    }

    try {

        const [rows] = await pool.query(
            `SELECT *
            FROM procedures
            WHERE company_id = ?
            ORDER BY display_order ASC, id ASC`,
            [user.company_id]
        );

        res.json({
            success: true,
            procedures: rows
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Get Single Procedure
// ===============================
router.get('/:id', async (req, res) => {

    try {

        const [rows] = await pool.query(
            `SELECT *
             FROM procedures
             WHERE id = ? AND company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        const [forms] = await pool.query(
            `SELECT *
            FROM forms
            WHERE linked_procedure_id = ? AND company_id = ?
            ORDER BY form_code`,
            [req.params.id, req.user?.company_id]
        );

        if (rows.length === 0) {
            return res.status(404).json({
                success: false
            });
        }

        res.json({
            success: true,
            procedure: rows[0],
            forms: req.modulePermissions?.forms==='none' ? [] : forms
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Update Procedure
// ===============================
router.put('/update/:id', async (req, res) => {

    const {
        procedure_name,
        procedure_code
    } = req.body;

    try {

        await pool.query(
            `UPDATE procedures
             SET procedure_name = ?,
                 procedure_code = ?
             WHERE id = ? AND company_id = ?`,
            [
                procedure_name,
                procedure_code,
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
// Delete Procedure
// ===============================
router.delete('/delete/:id', async (req, res) => {

    try {

        await pool.query(
            `DELETE FROM procedures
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
// Procedure Detail
// ===============================
router.get('/detail/:id', async (req, res) => {

    try {

        const [rows] = await pool.query(
            `SELECT *
             FROM procedures
             WHERE id = ? AND company_id = ?`,
            [req.params.id, req.user.company_id]
        );

        if (rows.length === 0) {

            return res.status(404).json({
                success: false
            });

        }

        const [forms] = await pool.query(
            `SELECT *
             FROM forms
             WHERE linked_procedure_id = ? AND company_id = ?
             ORDER BY form_code`,
            [req.params.id, req.user?.company_id]
        );

        res.json({
            success: true,
            procedure: rows[0],
            forms: req.modulePermissions?.forms==='none' ? [] : forms
        });

    } catch (err) {

        console.error(err);

        res.status(500).json({
            success: false
        });

    }

});

// ===============================
// Save Procedure Content
// ===============================
router.put('/content/:id', async (req, res) => {

    const { content } = req.body;

    try {

        await pool.query(
            `UPDATE procedures
             SET content = ?
             WHERE id = ? AND company_id = ?`,
            [
                content,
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
// Upload Procedure PDF
// ===============================
router.post(
    "/upload-pdf/:id",
    (req,res,next)=>upload.single("pdf")(req,res,error=>{
        if(error)return res.status(error.code==='LIMIT_FILE_SIZE'?413:400).json({success:false,message:'PDF upload failed. Maximum size: 25 MB.'});
        next();
    }),
    async (req, res) => {

        try {

            if (!req.file) {

                return res.status(400).json({
                    success: false,
                    message: "Tiada PDF dipilih."
                });

            }

            // Basic PDF signature validation. This is not a malware scanner.
            const handle=await fs.promises.open(req.file.path,'r');
            let isPdf;
            try{
                const header=Buffer.alloc(5);
                const {bytesRead}=await handle.read(header,0,5,0);
                isPdf=bytesRead===5&&header.toString('ascii')==='%PDF-';
            }finally{await handle.close();}
            if(!isPdf){
                await fs.promises.unlink(req.file.path);
                return res.status(400).json({success:false,message:'Fail bukan PDF yang sah.'});
            }

            const pdfPath =
                "/uploads/procedures/" + req.file.filename;

            const [result]=await pool.query(

                `UPDATE procedures
                 SET pdf_file = ?
                 WHERE id = ? AND company_id = ?`,

                [
                    pdfPath,
                    req.params.id, req.user.company_id
                ]

            );

            if(!result.affectedRows){
                await fs.promises.unlink(req.file.path);
                return res.status(404).json({success:false});
            }
            res.json({

                success: true,
                pdf: pdfPath

            });

        } catch (err) {
            if(req.file)await fs.promises.unlink(req.file.path).catch(()=>{});
            console.error(err);

            res.status(500).json({

                success: false

            });

        }

    }
);

return router;
}
module.exports = createProcedureRouter();
module.exports.createProcedureRouter = createProcedureRouter;