async function loadFormList() {
    const routePanel = document.getElementById('mainContent');

    const centerPanel =
        document.querySelector('.center-panel');

    centerPanel.innerHTML =
        '<p>Loading...</p>';

    try {

        const response =
            await fetch('/api/forms/list');

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        let html = `
            <div class="form-page">

                <h2>📋 Senarai Form</h2>

                <button data-module-write="forms" onclick="showAddForm()">
                    ➕ Tambah Form
                </button>

                <hr>
        `;

        if (
            !result.forms ||
            result.forms.length === 0
        ) {

            html += `
                <p>Tiada form lagi.</p>
            `;

        } else {

            result.forms.forEach(form => {

                html += `
                    <div class="form-item">

                        <strong
                            style="cursor:pointer;color:blue"
                            onclick="openForm(${form.id})">

                            ${form.form_code}

                        </strong>

                        <button
                            data-module-write="forms" onclick="deleteForm(${form.id})">

                            🗑 Delete

                        </button>

                        <br>

                        ${form.form_name}

                        <hr>

                    </div>
                `;

            });

        }

        html += `
            </div>
        `;

        centerPanel.innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        centerPanel.innerHTML =
            '<p>Ralat sistem.</p>';

    }

}

function showAddForm() {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;

    const centerPanel =
        document.querySelector('.center-panel');

    centerPanel.innerHTML = `

        <h2>📋 Tambah Form</h2>

        <label>Kod Form</label>
        <br>

        <input
            type="text"
            id="formCode">

        <br><br>

        <label>Nama Form</label>
        <br>

        <input
            type="text"
            id="formName">

        <br><br>

        <br><br>

        <label>Linked Procedure</label>
        <br>

        <select id="linkedProcedure">

            <option value="">
                -- Tiada --
            </option>

        </select>

        <button
            data-module-write="forms" onclick="saveForm()">

            Simpan

        </button>

        <button
            onclick="loadFormList()">

            Batal

        </button>

    `;
    loadProcedureOptions();
}

async function saveForm() {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const formCode =
        document.getElementById(
            'formCode'
        ).value.trim();

    const formName =
        document.getElementById(
            'formName'
        ).value.trim();

    const linkedProcedure =
    document.getElementById(
        'linkedProcedure'
    ).value;

    if (!formCode || !formName) {

        alert(
            'Sila lengkapkan maklumat.'
        );

        return;

    }

    try {

        const response =
            await fetch(
                '/api/forms/create',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type':
                            'application/json'
                    },
                    body: JSON.stringify({
                        form_code: formCode,
                        form_name: formName,
                        linked_procedure_id:
                            linkedProcedure || null
                    })
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert(
                'Form berjaya disimpan.'
            );

            loadFormList();

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert(
            'Ralat sistem.'
        );

    }

}

async function openForm(id) {
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                `/api/forms/detail/${id}`
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (!result.success) {

            alert('Form tidak dijumpai.');
            return;

        }

        const form =
            result.form;

        let html = `

            <h2>
                📋 ${form.form_name}
            </h2>

            <button
                data-module-write="forms" onclick="showEditForm(${form.id})">

                ✏ Edit Form

            </button>

            <br><br>

            <p>
                <strong>Code:</strong>
                ${form.form_code}
            </p>

            <hr>

            <h3>Fields</h3>

        `;

        if (result.fields.length === 0) {

            html += `
                <p>
                    Tiada field lagi.
                </p>
            `;

        } else {

            result.fields.forEach(field => {

                html += `
                    <div>

                        ${field.field_label}

                        <small>
                            (${field.field_type})
                        </small>

                        <button
                            data-module-write="forms" onclick="
                                editField(
                                    ${field.id},
                                    '${field.field_label}',
                                    '${field.field_type}',
                                    ${form.id}
                                )
                            ">

                            ✏ Edit

                        </button>

                        <button
                            data-module-write="forms" onclick="
                                deleteField(
                                    ${field.id},
                                    ${form.id}
                                )
                            ">

                            🗑 Delete

                        </button>

                    </div>

                    <br>
                `;

            });

        }

        html += `

            <hr>

            <section data-module-write="forms"><h3>Tambah Field</h3>

            <label>Field Label</label>
            <br>

            <input
                type="text"
                id="fieldLabel">

            <br><br>

            <label>Field Type</label>
            <br>

            <select id="fieldType">

                <option value="text">
                    Text
                </option>

                <option value="textarea">
                    Text Area
                </option>

                <option value="date">
                    Date
                </option>

                <option value="dropdown">
                    Dropdown
                </option>

            </select>

            <br><br>

            <button
                data-module-write="forms" onclick="saveField(${form.id})">

                ➕ Tambah Field

            </button></section>

            <br><br>

            <button
                onclick="previewForm(${form.id})">

                👁 Preview Form

            </button>

            <button
                onclick="viewRecords(${form.id})">

                📝 Records

            </button>

            <button
                onclick="loadFormList()">

                ← Back

            </button>

        `;

        document.querySelector(
            '.center-panel'
        ).innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

    }

}

async function saveField(formId) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const fieldLabel =
        document.getElementById(
            'fieldLabel'
        ).value.trim();

    const fieldType =
        document.getElementById(
            'fieldType'
        ).value;

    if (!fieldLabel) {

        alert('Isi nama field.');

        return;

    }

    try {

        const response =
            await fetch(
                '/api/forms/field/create',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type':
                            'application/json'
                    },
                    body: JSON.stringify({
                        form_id: formId,
                        field_label: fieldLabel,
                        field_type: fieldType
                    })
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            openForm(formId);

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

    }

}

async function previewForm(id) {
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                `/api/forms/detail/${id}`
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (!result.success) {

            alert('Form tidak dijumpai.');
            return;

        }

        const form =
            result.form;

        let html = `

            <h2>
                📋 ${form.form_name}
            </h2>

            <p>
                <strong>Code:</strong>
                ${form.form_code}
            </p>

            <hr>

        `;

        result.fields.forEach(field => {

            html += `
                <div>

                    <label>
                        ${field.field_label}
                    </label>

                    <br>
            `;

            if (
                field.field_type === 'text'
            ) {

                html += `
                    <input
                        type="text"
                        data-field-id="${field.id}"
                        class="form-input"
                        style="
                            width:300px;
                        ">
                `;

            }

            else if (
                field.field_type === 'textarea'
            ) {

                html += `
                    <textarea
                        data-field-id="${field.id}"
                        class="form-input"
                        style="
                            width:500px;
                            height:100px;
                        ">
                    </textarea>
                `;

            }

            else if (
                field.field_type === 'date'
            ) {

                html += `
                    <input
                        type="date"
                        data-field-id="${field.id}"
                        class="form-input">
                `;

            }

            else if (
                field.field_type === 'dropdown'
            ) {

                html += `
                    <select
                    data-field-id="${field.id}"
                    class="form-input">
                        <option>
                            Pilih
                        </option>
                    </select>
                `;

            }

            html += `
                    <br><br>

                </div>
            `;

        });

        html += `

            <button
                data-module-write="forms" onclick="submitForm(${form.id})">

                Submit

            </button>

            <button
                onclick="openForm(${form.id})">

                ← Builder

            </button>

        `;

        document.querySelector(
            '.center-panel'
        ).innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function submitForm(formId) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const inputs =
        document.querySelectorAll(
            '.form-input'
        );

    const values = [];

    inputs.forEach(input => {

        values.push({

            field_id:
                input.dataset.fieldId,

            value:
                input.value

        });

    });

    try {

        const response =
            await fetch(
                '/api/forms/submit',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type':
                            'application/json'
                    },
                    body: JSON.stringify({

                        form_id: formId,

                        values

                    })
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            alert(
                'Form berjaya dihantar.'
            );

        } else {

            alert(
                'Gagal submit.'
            );

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert(
            'Ralat sistem.'
        );

    }

}

async function viewRecords(formId) {
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                `/api/forms/records/${formId}`
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        let html = `

            <h2>
                📝 Records
            </h2>

            <hr>

        `;

        if (
            result.records.length === 0
        ) {

            html += `
                <p>
                    Tiada record.
                </p>
            `;

        } else {

            result.records.forEach(record => {

                html += `

                    <div>

                        Record #${record.id}

                        <br>

                        ${record.submitted_at}

                        <br><br>

                        <button
                            onclick="
                                openRecord(
                                    ${record.id},
                                    ${formId}
                                )
                            ">

                            👁 View

                        </button>

                        <hr>

                    </div>

                `;

            });

        }

        html += `

            <button
                onclick="openForm(${formId})">

                ← Back

            </button>

        `;

        document.querySelector(
            '.center-panel'
        ).innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

    }

}

async function openRecord(
    recordId,
    formId
) {
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                `/api/forms/record/${recordId}`
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        let html = `

            <h2>
                📝 Record Detail
            </h2>

            <hr>

        `;

        result.values.forEach(item => {

            html += `

                <p>

                    <strong>

                        ${item.field_label}

                    </strong>

                    <br>

                    ${item.field_value}

                </p>

                <hr>

            `;

        });

        html += `

            <button
                onclick="
                    viewRecords(
                        ${formId}
                    )
                ">

                ← Records

            </button>

        `;

        document.querySelector(
            '.center-panel'
        ).innerHTML = html;

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

    }

}

async function loadProcedureOptions() {
    if (window.luqModuleCanView && !window.luqModuleCanView("procedure")) return;
    const routePanel = document.getElementById('mainContent');

    try {

        const response =
            await fetch(
                '/api/procedures/list'
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        const select =
            document.getElementById(
                'linkedProcedure'
            );

        result.procedures.forEach(proc => {

            select.innerHTML += `
                <option value="${proc.id}">
                    ${proc.procedure_code}
                    -
                    ${proc.procedure_name}
                </option>
            `;

        });

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

    }

}

async function deleteField(
    fieldId,
    formId
) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    if (
        !confirm(
            'Padam field ini?'
        )
    ) {
        return;
    }

    try {

        const response =
            await fetch(
                `/api/forms/field/delete/${fieldId}`,
                {
                    method: 'DELETE'
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            openForm(formId);

        } else {

            alert(
                'Gagal padam field.'
            );

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert(
            'Ralat sistem.'
        );

    }

}

async function deleteForm(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    if (
        !confirm(
            'Padam form ini?'
        )
    ) {
        return;
    }

    try {

        const response =
            await fetch(
                `/api/forms/delete/${id}`,
                {
                    method: 'DELETE'
                }
            );

        const result =
            await response.json();
        if (!routePanel?.isConnected) return;

        if (result.success) {

            loadFormList();

        } else {

            alert('Gagal padam.');

        }

    } catch (err) {
        if (!routePanel?.isConnected) return;

        console.error(err);

        alert('Ralat sistem.');

    }

}

async function showEditForm(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const response =
        await fetch(
            `/api/forms/detail/${id}`
        );

    const result =
        await response.json();
        if (!routePanel?.isConnected) return;

    const form =
        result.form;

    const centerPanel =
        document.querySelector('.center-panel');

    centerPanel.innerHTML = `

        <h2>
            ✏ Edit Form
        </h2>

        <label>
            Form Code
        </label>

        <br>

        <input
            id="editFormCode"
            value="${form.form_code}">

        <br><br>

        <label>
            Form Name
        </label>

        <br>

        <input
            id="editFormName"
            value="${form.form_name}">

        <br><br>

        <button
            data-module-write="forms" onclick="saveFormEdit(${form.id})">

            💾 Save

        </button>

        <button
            onclick="openForm(${form.id})">

            Cancel

        </button>

    `;

}

async function saveFormEdit(id) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const form_code =
        document.getElementById(
            'editFormCode'
        ).value;

    const form_name =
        document.getElementById(
            'editFormName'
        ).value;

    const response =
        await fetch(
            `/api/forms/update/${id}`,
            {
                method: 'PUT',
                headers: {
                    'Content-Type':
                        'application/json'
                },
                body: JSON.stringify({
                    form_code,
                    form_name
                })
            }
        );

    const result =
        await response.json();
        if (!routePanel?.isConnected) return;

    if (result.success) {

        alert(
            'Form berjaya dikemaskini.'
        );

        openForm(id);

    }

}

async function editField(
    fieldId,
    oldLabel,
    oldType,
    formId
) {
    if (window.luqModuleCanManage && !window.luqModuleCanManage('forms')) return;
    const routePanel = document.getElementById('mainContent');

    const newLabel =
        prompt(
            'Field Label',
            oldLabel
        );

    if (!newLabel) {
        return;
    }

    const response =
        await fetch(
            `/api/forms/field/update/${fieldId}`,
            {
                method: 'PUT',
                headers: {
                    'Content-Type':
                        'application/json'
                },
                body: JSON.stringify({
                    field_label: newLabel
                })
            }
        );

    const result =
        await response.json();
        if (!routePanel?.isConnected) return;

    if (result.success) {

        openForm(formId);

    }

}