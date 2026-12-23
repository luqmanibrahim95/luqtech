function getStatusBadge(status) {

    switch (status.toLowerCase()) {

        case "draft":
            return "badge badge-draft";

        case "released":
            return "badge badge-release";

        case "obsolete":
            return "badge badge-obsolete";

        default:
            return "badge";
    }

}

async function loadProcedureList() {
    const routePanel = document.getElementById('mainContent');

    const centerPanel =
        document.querySelector('.center-panel');

    centerPanel.innerHTML = `
        <h2>📄 Senarai Prosedur</h2>
        <p>Loading...</p>
    `;

    try {

        const response =
            await fetch('/api/procedures/list');

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (!result.success) {

            centerPanel.innerHTML = `
                <p>Gagal ambil data.</p>
            `;

            return;
        }

        let html = `
            <div class="procedure-page">

                <h2>📄 Senarai Prosedur</h2>

                <button
                class="btn btn-primary"
                data-module-write="procedure" onclick="showAddProcedureForm()">
                ➕ Tambah Procedure
                </button>

                <hr>

                <div class="procedure-container">
        `;

        if (result.procedures.length === 0) {

            html += `
                <p>Tiada prosedur lagi.</p>
            `;

        } else {

            result.procedures.forEach(proc => {

                html += `
                    <div class="card procedure-item">

                        <strong
                            class="procedure-code"
                            onclick="openProcedure(${proc.id})">

                            ${proc.procedure_code}

                        </strong>
                        <br>

                        <div class="procedure-name">

                            ${proc.procedure_name} 

                        </div>

                        <br>

                        <div class="procedure-meta">
                            <span class="badge badge-revision">
                                Rev.${proc.revision_no}
                            </span>
                            <span class="${getStatusBadge(proc.status)}">
                                 ${proc.status}
                            </span>
                        </div>

                        <button
                        class="btn btn-secondary"
                        data-module-write="procedure" onclick="editProcedure(${proc.id})">
                        ✏ Edit
                        </button>

                        <button
                        class="btn btn-danger"
                        data-module-write="procedure" onclick="deleteProcedure(${proc.id})">
                        🗑 Delete
                        </button>

                        <br><br>

                    </div>
                `;

            });

        }

        html += `
                </div>
            </div>
        `;

        centerPanel.innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        centerPanel.innerHTML = `
            <p>Ralat sistem.</p>
        `;
    }
}

function showAddProcedureForm() {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;

    const centerPanel = document.querySelector('.center-panel');

    centerPanel.innerHTML = `
        <div class="procedure-page">

            <h2>📄 Tambah Prosedur</h2>

            <hr>

            <label>Nama Prosedur</label><br>
            <input type="text" id="procedureName"><br><br>

            <label>Kod Prosedur</label><br>
            <input type="text" id="procedureCode"><br><br>

            <button data-module-write="procedure" onclick="saveProcedure()">
                Simpan
            </button>

            <button onclick="loadProcedureList()">
                Batal
            </button>

        </div>
    `;
}

async function saveProcedure() {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    const procedureName =
        document.getElementById('procedureName').value.trim();

    const procedureCode =
        document.getElementById('procedureCode').value.trim();

    if (!procedureName || !procedureCode) {

        alert('Sila lengkapkan maklumat.');

        return;
    }

    try {

        const response = await fetch(
            '/api/procedures/create',
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    procedure_name: procedureName,
                    procedure_code: procedureCode
                })
            }
        );

        const result = await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert('Prosedur berjaya disimpan.');

            loadProcedureList();

        } else {

            alert(result.message || 'Gagal simpan.');

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function editProcedure(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(`/api/procedures/${id}`);

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (!result.success) {
            alert('Data tidak dijumpai.');
            return;
        }

        const proc =
            result.procedure;

        const centerPanel =
            document.querySelector('.center-panel');

        centerPanel.innerHTML = `
            <h2>✏ Edit Procedure</h2>

            <label>Nama Procedure</label>
            <br>
            <input
                type="text"
                id="procedureName"
                value="${proc.procedure_name}">
            <br><br>

            <label>Kod Procedure</label>
            <br>
            <input
                type="text"
                id="procedureCode"
                value="${proc.procedure_code}">
            <br><br>

            <button data-module-write="procedure" onclick="updateProcedure(${proc.id})">
                Simpan
            </button>

            <button onclick="loadProcedureList()">
                Batal
            </button>
        `;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function updateProcedure(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    const procedureName =
        document.getElementById('procedureName').value.trim();

    const procedureCode =
        document.getElementById('procedureCode').value.trim();

    try {

        const response =
            await fetch(
                `/api/procedures/update/${id}`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        procedure_name: procedureName,
                        procedure_code: procedureCode
                    })
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert('Procedure berjaya dikemaskini.');

            loadProcedureList();

        } else {

            alert('Gagal kemaskini.');

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function deleteProcedure(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    const confirmDelete = confirm(
        'Adakah anda pasti mahu padam prosedur ini?'
    );

    if (!confirmDelete) {
        return;
    }

    try {

        const response =
            await fetch(
                `/api/procedures/delete/${id}`,
                {
                    method: 'DELETE'
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert('Prosedur berjaya dipadam.');

            loadProcedureList();

        } else {

            alert('Gagal padam prosedur.');

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function openProcedure(id) {
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                `/api/procedures/detail/${id}`
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (!result.success) {

            alert('Procedure tidak dijumpai.');
            return;

        }

        const proc =
            result.procedure;

        const forms =
            result.forms || [];

        const centerPanel =
            document.querySelector('.center-panel');

        centerPanel.innerHTML = `

            <h2>
                📄 ${proc.procedure_name}
            </h2>

            <p>
                <strong>Code:</strong>
                ${proc.procedure_code}
            </p>

            <p>
                <strong>Revision:</strong>
                ${proc.revision_no}
            </p>

            <p>
                <strong>Status:</strong>
                ${proc.status}
            </p>

            <hr>

           <h3>📄 Procedure Document</h3>

                <div class="pdf-box">

                    ${
                        proc.pdf_file

                        ?

                        `

                        <iframe
                            src="${proc.pdf_file}"
                            class="pdf-viewer">
                        </iframe>

                        <br>

                        <a
                            href="${proc.pdf_file}"
                            target="_blank"
                            class="btn btn-primary">

                            📥 Download PDF

                        </a>

                        `

                        :

                        `

                        <p
                            style="
                                color:#888;
                                margin-bottom:15px;
                            ">

                            Tiada PDF dimuat naik.

                        </p>

                        `

                    }

                    <br>

                    <input
                        type="file"
                        id="pdfUpload" data-module-write="procedure"
                        accept="application/pdf">

                    <button
                        class="btn btn-primary"
                        data-module-write="procedure" onclick="uploadProcedurePDF(${proc.id})">

                        📤 Upload PDF

                    </button>

                </div>

                <hr>

            <h3>
                📋 Related Forms
            </h3>

        `;

        if (result.forms &&
            result.forms.length > 0) {

            result.forms.forEach(form => {

                centerPanel.innerHTML += `

                    <div>

                        <button
                            onclick="previewForm(${form.id})">

                            📋 ${form.form_code}
                            -
                            ${form.form_name}

                        </button>

                    </div>

                `;

            });

        }

        centerPanel.innerHTML += `

            <br>

            <button
                onclick="loadProcedureList()">

                ← Back

            </button>

        `;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}
/*
async function saveProcedureContent(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    const content =
        document.getElementById(
            'procedureContent'
        ).value;

    try {

        const response =
            await fetch(
                `/api/procedures/content/${id}`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type':
                            'application/json'
                    },
                    body: JSON.stringify({
                        content
                    })
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert(
                'Content berjaya disimpan.'
            );

        } else {

            alert(
                'Gagal simpan content.'
            );

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}
*/

async function uploadProcedurePDF(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('procedure')) return;
    const routePanel = document.getElementById('mainContent');

    const file =
        document
        .getElementById("pdfUpload")
        .files[0];

    if (!file) {

        alert("Sila pilih PDF dahulu.");

        return;

    }

    const formData =
        new FormData();

    formData.append(
        "pdf",
        file
    );

    try {

        const response =
            await fetch(

                `/api/procedures/upload-pdf/${id}`,

                {

                    method: "POST",

                    body: formData

                }

            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert("PDF berjaya dimuat naik.");

            openProcedure(id);

        } else {

            alert(result.message);

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert("Upload gagal.");

    }

}